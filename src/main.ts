import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  powerMonitor,
  screen,
  type IpcMainInvokeEvent
} from 'electron'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import started from 'electron-squirrel-startup'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import {
  closeDatabase,
  getDatabase,
  initializeDatabase,
  saveDatabase
} from './database'
import { ipcChannels } from './lib/ipc/channels'
import {
  getApiConnection,
  setApiMainWindow,
  startApiServer,
  stopApiServer
} from './main/api'
import {
  bootstrap,
  type BootstrapData,
  loadPullRequestList
} from './main/bootstrap'
import { startDatabasePruning } from './main/database-pruning'
import {
  type DetailSyncCandidate,
  loadDetailSyncCandidates
} from './main/detail-sync-candidates'
import {
  ListSyncScheduler,
  type RateLimitBudget,
  windowStateOf
} from './main/list-sync-scheduler'
import {
  parsePollTokenArguments,
  parseReportingEnabled
} from './main/ipc-arguments'
import { installNavigationGuards } from './main/navigation-guard'
import { installProcessErrorHandlers, runStartup } from './main/process-errors'
import { isSessionExpired, onSessionExpired } from './main/session-expiry'
import {
  broadcastResourceUpdated,
  getCachedUserLogin,
  sendPullRequestResourceEvents,
  setCachedUserLogin
} from './main/send-resource-events'
import { isGitHubUrl, openExternalUrl } from './main/external-url'
import { signOut } from './main/sign-out'
import { showAppWindow } from './main/single-instance'
import {
  parseRendererProductEvent,
  shutdownProductAnalytics,
  startProductAnalytics,
  trackProductEvent
} from './main/product-analytics'
import {
  createSyncStatusReporter,
  describeSyncFailure
} from './main/sync-status'
import { setManualSyncHandler } from './main/sync-requests'
import {
  endSyncSession,
  runInBatches,
  syncSessionSignal
} from './main/sync-session'
import { taskManager } from './main/task-manager'
import {
  checkForUpdates,
  getUpdateStatus,
  installUpdate,
  startUpdates,
  stopUpdates
} from './main/updates/service'
import { startUsagePingScheduler } from './main/usage-ping'
import { developmentUserDataPath } from './main/user-data-path'
import {
  isUsageReportingEnabled,
  setUsageReportingEnabled
} from './main/usage-settings'
import { clearGitHubData } from './sync/operations/clear-github-data'
import { markListSynced } from './sync/operations/list-sync-state'
import { pruneDatabase } from './sync/operations/prune-database'
import { deletePullRequestData } from './sync/operations/delete-pull-request'
import {
  syncPullRequests,
  syncStalePullRequests
} from './sync/operations/sync-pull-requests'
import { syncPullRequestDetails } from './sync/operations/sync-pull-request-details'
import {
  disposeAppRuntime,
  getAppRuntime,
  initializeAppRuntime,
  tryGetAppRuntime
} from './sync/runtime'
import { BackgroundSyncer } from './sync/services/background-syncer'
import { RateLimitTracker } from './sync/services/rate-limit-tracker'
import { RequestBroker } from './sync/services/request-broker'
import type { RequestKind } from './sync/errors'
import type { SyncResult } from './sync/schemas/domain'
import { initializeTelemetry, shutdownTelemetry } from './telemetry/lifecycle'
import { withSpan } from './telemetry/span'
import { getTelemetryStore } from './telemetry/store'
import type {
  QueryLogsParams,
  QueryTracesParams,
  TelemetryBatch
} from './telemetry/types'
import { loadToken } from './auth'
import { rendererOrigin } from './main/api/request-guard'
import {
  clearStoredToken,
  getCurrentUser,
  pollForTokenOperation,
  requestDeviceCodeOperation
} from './main/api/operations/auth'

// Built during startup so the first window load doesn't wait for it. Later
// requests (a renderer reload) build fresh data instead of reusing it.
let pendingBootstrap: Promise<BootstrapData> | null = null
let mainWindow: BrowserWindow | null = null
let isStartupComplete = false

installProcessErrorHandlers()

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit()
}

if (!app.isPackaged) {
  app.commandLine.appendSwitch('remote-debugging-port', '9222')
}

// In packaged builds the OS uses the icon baked in by Electron Forge
// (`packagerConfig.icon`). When running unpackaged (e.g. `yarn start` or via
// npx) that icon is not applied, so Electron falls back to its default icon.
// Point at the icon files in the project root so dev builds show the Pull
// Panda icon in the taskbar and dock.
const developmentIconPath = app.isPackaged
  ? null
  : path.join(
      app.getAppPath(),
      process.platform === 'win32' ? 'icon.ico' : 'icon.png'
    )

// Unpackaged dev builds report the app name as "Electron" (it comes from the
// Electron binary's bundle, not package.json), which shows up in the dock
// tooltip and menu bar. Set it explicitly so dev matches the packaged name.
if (!app.isPackaged) {
  app.setName('Pull Panda')

  // Must run before anything reads userData and before the single-instance
  // lock below, which is tied to the userData folder.
  app.setPath('userData', developmentUserDataPath(app.getPath('appData')))
}

app.commandLine.appendSwitch('font-render-hinting', 'none')

// Each instance keeps its own in-memory copy of the database and would
// overwrite the other's database and API port files. A second launch quits
// before opening either and hands focus to the window that is already open.
const hasSingleInstanceLock = app.requestSingleInstanceLock()

if (hasSingleInstanceLock) {
  app.on('second-instance', () => {
    showAppWindow({
      canCreateWindow: isStartupComplete,
      createWindow,
      window: mainWindow
    })
  })
} else {
  console.log('Pull Panda is already running. Focusing the open window.')
  app.quit()
}

// Registers an IPC handler whose invocation is recorded as a telemetry span, so
// the time spent handling each renderer request shows up in the dashboard.
function handleWithSpan<Args extends unknown[], Result>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: Args) => Result
): void {
  ipcMain.handle(channel, (event, ...args: Args) =>
    withSpan(
      `ipc ${channel}`,
      { kind: 'server', attributes: { 'ipc.channel': channel } },
      () => handler(event, ...args)
    )
  )
}

function setupIpcHandlers(): void {
  handleWithSpan(ipcChannels.ApiGetConnection, () => {
    return getApiConnection()
  })

  handleWithSpan(ipcChannels.GetBootstrapData, () => {
    const data = pendingBootstrap ?? bootstrap(getCachedUserLogin())

    pendingBootstrap = null

    return data
  })

  handleWithSpan(ipcChannels.GetTasks, () => {
    return taskManager.getTasks()
  })

  handleWithSpan(ipcChannels.AuthRequestDeviceCode, () => {
    const runtime = getAppRuntime()

    return runtime.runPromise(requestDeviceCodeOperation)
  })

  handleWithSpan(
    ipcChannels.AuthPollToken,
    (_event, deviceCode: unknown, interval: unknown) => {
      const input = parsePollTokenArguments(deviceCode, interval)
      const runtime = getAppRuntime()

      return runtime.runPromise(pollForTokenOperation(input)).then((result) => {
        // A session that expired skipped the sign-out reset, so the previous
        // token's pause and budgets may still be around.
        resetRequestLimits(runtime)
          .then(() => startSyncing(runtime))
          .catch((error) => {
            console.error('Failed to resume sync after sign-in:', error)
          })

        return result
      })
    }
  )

  handleWithSpan(ipcChannels.AuthClearToken, () => {
    const runtime = getAppRuntime()

    return signOut({
      clearData: async () => {
        await runtime.runPromise(clearGitHubData)

        lastSearchSyncedIds = new Set()
        lastStaleSyncAt = 0
        setCachedUserLogin(undefined)
        saveDatabase()
      },
      clearToken: () => runtime.runPromise(clearStoredToken),
      stopSyncing: () => stopSyncing(runtime)
    })
  })

  // Sign-in only ever opens GitHub's device verification page.
  handleWithSpan(ipcChannels.AuthOpenUrl, (_event, url: unknown) => {
    return openExternalUrl(url, isGitHubUrl)
  })

  handleWithSpan(ipcChannels.OpenUrl, (_event, url: unknown) => {
    return openExternalUrl(url)
  })

  handleWithSpan(ipcChannels.UpdaterCheck, () => {
    return checkForUpdates()
  })

  handleWithSpan(ipcChannels.UpdaterGetStatus, () => {
    return getUpdateStatus()
  })

  handleWithSpan(ipcChannels.UpdaterInstall, () => {
    return installUpdate()
  })

  handleWithSpan(ipcChannels.AuthGetUser, async () => {
    const runtime = getAppRuntime()
    const user = await runtime.runPromise(getCurrentUser)

    setCachedUserLogin(user?.login ?? undefined)

    return user
  })

  handleWithSpan(ipcChannels.WindowClose, () => {
    mainWindow?.close()
  })

  handleWithSpan(ipcChannels.WindowMaximize, () => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize()
    } else {
      mainWindow?.maximize()
    }
  })

  handleWithSpan(ipcChannels.WindowMinimize, () => {
    mainWindow?.minimize()
  })

  handleWithSpan(ipcChannels.GetSyncerStats, () => {
    const runtime = getAppRuntime()

    return runtime.runPromise(
      Effect.flatMap(BackgroundSyncer, (syncer) => syncer.getMonitoringData)
    )
  })

  handleWithSpan(ipcChannels.UsageGetReportingEnabled, () => {
    return isUsageReportingEnabled()
  })

  handleWithSpan(
    ipcChannels.UsageSetReportingEnabled,
    (_event, enabled: unknown) => {
      setUsageReportingEnabled(parseReportingEnabled(enabled))
    }
  )

  ipcMain.on(ipcChannels.ProductAnalyticsTrack, (_event, payload: unknown) => {
    const event = parseRendererProductEvent(payload)

    if (event) {
      trackProductEvent(event)
    }
  })

  // Telemetry handlers are registered directly (not via handleWithSpan) so that
  // observing the telemetry does not itself generate telemetry.
  ipcMain.handle(ipcChannels.TelemetryEnabled, () => {
    return getTelemetryStore() !== null
  })

  ipcMain.handle(
    ipcChannels.TelemetryRecord,
    (_event, batch: TelemetryBatch) => {
      const store = getTelemetryStore()

      if (!store) {
        return
      }

      store.recordSpans(batch.spans)
      store.recordLogs(batch.logs)
    }
  )

  ipcMain.handle(
    ipcChannels.TelemetryQueryTraces,
    (_event, params: QueryTracesParams) => {
      return getTelemetryStore()?.queryTraces(params) ?? []
    }
  )

  ipcMain.handle(ipcChannels.TelemetryGetTrace, (_event, traceId: string) => {
    return (
      getTelemetryStore()?.getTrace(traceId) ?? {
        traceId,
        spans: [],
        logs: []
      }
    )
  })

  ipcMain.handle(
    ipcChannels.TelemetryQueryLogs,
    (_event, params: QueryLogsParams) => {
      return getTelemetryStore()?.queryLogs(params) ?? []
    }
  )

  ipcMain.handle(ipcChannels.TelemetryGetStats, () => {
    return (
      getTelemetryStore()?.stats() ?? {
        traceCount: 0,
        spanCount: 0,
        logCount: 0,
        errorTraceCount: 0,
        operations: []
      }
    )
  })
}

const createWindow = () => {
  const { workAreaSize } = screen.getPrimaryDisplay()
  const margin = 80
  const width = Math.min(1600, Math.max(1200, workAreaSize.width - margin))
  const height = Math.min(1000, Math.max(700, workAreaSize.height - margin))

  mainWindow = new BrowserWindow({
    frame: false,
    height,
    ...(developmentIconPath ? { icon: developmentIconPath } : {}),
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 12, y: 10 },
    webPreferences: {
      // Dev builds are driven over CDP (agent-browser); with throttling on,
      // Chromium freezes rAF and IntersectionObserver while the window is
      // hidden, which breaks that automation. Packaged builds keep the
      // battery-friendly default.
      backgroundThrottling: app.isPackaged,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
      // The preload only uses contextBridge and ipcRenderer, which work in a
      // sandboxed renderer.
      sandbox: true
    },
    width
  })

  taskManager.setMainWindow(mainWindow)
  setApiMainWindow(mainWindow)

  // Clear the module-level, API and TaskManager window references when the window
  // closes. Otherwise late-firing timers (e.g. the periodic PR sync) keep
  // dereferencing a destroyed BrowserWindow and crash with "Object has been
  // destroyed" on the next `.webContents.send`.
  mainWindow.on('closed', () => {
    mainWindow = null
    taskManager.setMainWindow(null)
    setApiMainWindow(null)
  })

  // Sync when the user comes back to the app, and let the per-PR syncer
  // slow down while the window is in the background.
  mainWindow.on('focus', () => {
    setSyncerWindowFocused(true)
    listSyncScheduler.requestSync()
  })

  mainWindow.on('blur', () => {
    setSyncerWindowFocused(false)
  })

  const indexPath = path.join(
    __dirname,
    `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`
  )

  installNavigationGuards(
    mainWindow.webContents,
    MAIN_WINDOW_VITE_DEV_SERVER_URL ?? pathToFileURL(indexPath).href
  )

  // and load the index.html of the app.
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL)
  } else {
    mainWindow.loadFile(indexPath)
  }
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error'
}

async function syncOnePullRequestDetail(
  pullRequest: DetailSyncCandidate,
  currentUserLogin: string | undefined,
  deletedPullRequestIds: string[],
  errors: string[]
): Promise<void> {
  const runtime = getAppRuntime()
  const signal = syncSessionSignal()

  try {
    const result = await runtime.runPromise(
      syncPullRequestDetails({
        pullRequestId: pullRequest.id,
        owner: pullRequest.repositoryOwner,
        repositoryName: pullRequest.repositoryName,
        pullNumber: pullRequest.number
      }),
      { signal }
    )

    if (result.notFound) {
      await runtime.runPromise(deletePullRequestData(pullRequest.id), {
        signal
      })
      deletedPullRequestIds.push(pullRequest.id)
    } else if (mainWindow) {
      await sendPullRequestResourceEvents(
        mainWindow,
        pullRequest.id,
        currentUserLogin
      )
    }
  } catch (error) {
    errors.push(`PR #${pullRequest.number}: ${errorMessageOf(error)}`)
    console.error(
      `Failed to sync details for PR #${pullRequest.number}:`,
      error
    )
  }
}

// If any PRs were deleted (gone from GitHub or pruned), send the updated list
// to the renderer.
async function notifyDeletedPullRequests(
  deletedPullRequestIds: string[]
): Promise<void> {
  if (deletedPullRequestIds.length === 0 || !mainWindow) {
    return
  }

  await notifyPullRequestList()

  console.log(`Removed ${deletedPullRequestIds.length} PRs from the list`)
}

// Reads the current GitHub budget for one API. Returns null when nothing is
// known yet or the reported window has already reset.
async function readBudget(kind: RequestKind): Promise<RateLimitBudget | null> {
  const runtime = tryGetAppRuntime()

  if (!runtime) {
    return null
  }

  const snapshot = await runtime.runPromise(
    Effect.flatMap(RateLimitTracker, (tracker) => tracker.snapshot(kind))
  )

  if (!snapshot || snapshot.resetAt * 1000 < Date.now()) {
    return null
  }

  return snapshot
}

function isBudgetLow(budget: RateLimitBudget | null): boolean {
  return budget !== null && budget.remaining < budget.limit * 0.1
}

let detailSyncInFlight = false
let detailSyncRerunRequested = false

// Runs detail passes one at a time. A request that arrives during a pass
// starts another pass once it finishes, so newly found PRs are not skipped.
async function syncAllPullRequestDetails(): Promise<void> {
  if (detailSyncInFlight) {
    detailSyncRerunRequested = true

    return
  }

  detailSyncInFlight = true

  try {
    do {
      detailSyncRerunRequested = false
      await runDetailSyncPass()
    } while (detailSyncRerunRequested)
  } finally {
    detailSyncInFlight = false
  }
}

async function runDetailSyncPass(): Promise<void> {
  const runtime = getAppRuntime()
  const signal = syncSessionSignal()
  const activePullRequestIds = await runtime.runPromise(
    Effect.flatMap(BackgroundSyncer, (syncer) => syncer.getActivePullRequestIds)
  )

  const restBudget = await readBudget('rest')
  const candidates = loadDetailSyncCandidates(
    getDatabase(),
    activePullRequestIds,
    isBudgetLow(restBudget)
  )
  const total = candidates.length

  if (total === 0) {
    return
  }

  console.log(`Starting background sync for ${total} PRs needing updates`)

  const task = taskManager.createTask('syncPullRequestDetails', {
    message: 'Synchronizing pull requests...',
    metadata: { totalPullRequests: total }
  })

  taskManager.startTask(task.id)
  taskManager.updateTaskProgress(task.id, {
    current: 0,
    total,
    message: `Syncing 0/${total} pull requests`
  })

  let completed = 0
  const errors: string[] = []

  const currentUserLogin = await getUserLogin()

  const deletedPullRequestIds: string[] = []

  // Signing out ends the session; the remaining batches of the old account's
  // pull requests are then skipped.
  await runInBatches(
    candidates,
    5,
    async (pullRequest) => {
      await syncOnePullRequestDetail(
        pullRequest,
        currentUserLogin,
        deletedPullRequestIds,
        errors
      )

      completed++

      taskManager.updateTaskProgress(task.id, {
        current: completed,
        total,
        message: `Syncing ${completed}/${total} pull requests`
      })
    },
    signal
  )

  await notifyDeletedPullRequests(deletedPullRequestIds)

  if (errors.length > 0) {
    taskManager.failTask(
      task.id,
      `${errors.length} pull requests failed to sync`
    )
  } else {
    taskManager.completeTask(task.id)
  }

  console.log('Background sync for all PR details completed')
}

// Returns the signed-in user's login. It only asks GitHub when nothing is
// cached, since syncs run every few seconds and the login rarely changes.
async function getUserLogin(): Promise<string | undefined> {
  return getCachedUserLogin() ?? fetchUserLogin()
}

async function fetchUserLogin(): Promise<string | undefined> {
  const runtime = tryGetAppRuntime()

  if (!runtime) {
    return
  }

  const user = await runtime.runPromise(getCurrentUser)
  const login = user?.login ?? undefined

  setCachedUserLogin(login)

  return login
}

// Boot the persistence and service layer in dependency order: the database
// before anything else, telemetry (dev-only) before the runtime so the Effect
// tracer/logger can write spans and logs from the very first sync.
async function initializeServices(): Promise<
  ReturnType<typeof initializeAppRuntime>
> {
  setupIpcHandlers()

  await initializeDatabase()
  await initializeTelemetry()

  const runtime = initializeAppRuntime(loadToken)

  await startApiServer({
    allowedOrigin: rendererOrigin(MAIN_WINDOW_VITE_DEV_SERVER_URL),
    getToken: loadToken
  })

  return runtime
}

// Start the background syncer fiber via the runtime, then start the list sync
// scheduler, which runs its first sync right away.
async function startBackgroundSync(
  runtime: ReturnType<typeof initializeAppRuntime>
): Promise<void> {
  onSessionExpired(pauseSyncForExpiredSession)
  watchRequestPause(runtime)

  setManualSyncHandler(() => {
    showNextListSyncTask = true
    listSyncScheduler.requestSync()
  })

  // A laptop waking up has usually missed changes, so sync right away.
  powerMonitor.on('resume', () => {
    listSyncScheduler.requestSync()
  })
  powerMonitor.on('unlock-screen', () => {
    listSyncScheduler.requestSync()
  })

  // A token GitHub already rejected would only produce failing requests.
  if (!isSessionExpired()) {
    await startSyncing(runtime)
  }
}

// Starts the background syncer and the list sync scheduler. Safe to call when
// they are already running, e.g. after signing in again.
async function startSyncing(
  runtime: ReturnType<typeof initializeAppRuntime>
): Promise<void> {
  await runtime.runPromise(
    Effect.flatMap(BackgroundSyncer, (syncer) => syncer.start).pipe(
      Effect.catchTag('SyncerAlreadyRunningError', () => Effect.void),
      Effect.catchAll((error) => {
        console.error('Failed to start background syncer:', error)

        return Effect.void
      })
    )
  )

  reportSyncStatus({ type: 'signedIn' })
  listSyncScheduler.start()
}

// How often the footer checks whether GitHub traffic is paused for a rate
// limit. The pause is set deep inside the request broker, so it is polled
// rather than pushed.
const requestPauseCheckIntervalMs = 5000

function watchRequestPause(
  runtime: ReturnType<typeof initializeAppRuntime>
): void {
  setInterval(() => {
    runtime
      .runPromise(Effect.flatMap(RequestBroker, (broker) => broker.pausedUntil))
      .then((until) => reportSyncStatus({ type: 'pauseChanged', until }))
      .catch((error) => {
        console.error('Failed to read the request pause:', error)
      })
  }, requestPauseCheckIntervalMs).unref()
}

// Stops the background syncer. Stopping one that isn't running is fine.
function stopBackgroundSyncer(
  runtime: ReturnType<typeof initializeAppRuntime>
): Promise<void> {
  return runtime.runPromise(
    Effect.flatMap(BackgroundSyncer, (syncer) => syncer.stop).pipe(
      Effect.catchAll(() => Effect.void)
    )
  )
}

// Stops every scheduler, interrupts the sync work in flight and forgets the
// pull requests the syncer was tracking.
async function stopSyncing(
  runtime: ReturnType<typeof initializeAppRuntime>
): Promise<void> {
  listSyncScheduler.stop()
  endSyncSession()
  reportSyncStatus({ type: 'signedOut' })

  await stopBackgroundSyncer(runtime)
  await runtime.runPromise(
    Effect.flatMap(BackgroundSyncer, (syncer) => syncer.reset)
  )
  await resetRequestLimits(runtime)
}

// Forgets the rate-limit pause and budgets, which belong to the token that
// was in use. The next account starts with GitHub's answer for its own token.
function resetRequestLimits(
  runtime: ReturnType<typeof initializeAppRuntime>
): Promise<void> {
  return runtime.runPromise(
    Effect.all([
      Effect.flatMap(RateLimitTracker, (tracker) => tracker.reset),
      Effect.flatMap(RequestBroker, (broker) => broker.reset)
    ]).pipe(Effect.asVoid)
  )
}

// GitHub rejected the stored token, so every sync request would fail the same
// way. Stop syncing and send the renderer back to sign-in. The token stays on
// disk; signing in again replaces it and restarts syncing.
function pauseSyncForExpiredSession(): void {
  console.warn('GitHub rejected the stored token. Pausing sync until sign-in.')

  listSyncScheduler.stop()
  setCachedUserLogin(undefined)
  reportSyncStatus({ type: 'signedOut' })

  const runtime = tryGetAppRuntime()

  if (runtime) {
    stopBackgroundSyncer(runtime).catch((error) => {
      console.error('Failed to stop background syncer:', error)
    })
  }

  mainWindow?.webContents.send(ipcChannels.AuthSessionExpired)
}

async function startApp(): Promise<void> {
  // macOS shows the dock icon from the app bundle in packaged builds, but
  // unpackaged dev builds need it set explicitly.
  if (developmentIconPath && process.platform === 'darwin') {
    app.dock?.setIcon(developmentIconPath)
  }

  const runtime = await initializeServices()

  const userLogin = await getUserLogin()
  pendingBootstrap = bootstrap(userLogin)

  // Started before the window so the renderer's first status request has an
  // updater to ask.
  startUpdates((status) => {
    mainWindow?.webContents.send(ipcChannels.UpdaterStatusChanged, status)
  })

  createWindow()
  isStartupComplete = true

  await startBackgroundSync(runtime)

  startUsagePingScheduler()
  startDatabasePruning(pruneStoredData)
  startProductAnalytics()
}

// Removes pull requests the user no longer sees and old soft-deleted rows,
// then compacts the file so the space is actually given back.
async function pruneStoredData(): Promise<void> {
  const runtime = getAppRuntime()
  const result = await runtime.runPromise(
    Effect.gen(function* () {
      const syncer = yield* BackgroundSyncer
      const activePullRequestIds = yield* syncer.getActivePullRequestIds

      return yield* pruneDatabase({ activePullRequestIds, now: Date.now() })
    })
  )

  if (
    result.deletedPullRequestIds.length > 0 ||
    result.softDeletedRowsRemoved > 0
  ) {
    getDatabase().run(sql.raw('VACUUM'))
    saveDatabase()
  }

  await notifyDeletedPullRequests(result.deletedPullRequestIds)
}

app.on('ready', () => {
  if (!hasSingleInstanceLock) {
    return
  }

  // runStartup handles its own errors, so the promise never rejects.
  void runStartup({
    onFailure: (message) => {
      dialog.showErrorBox('Pull Panda could not start', message)
      app.quit()
    },
    start: startApp
  })
})

let staleSyncInFlight = false
let lastSearchSyncedIds: Set<string> = new Set()
let lastStaleSyncAt = 0
// Set by a manual refresh so that run shows up in the footer. Timed runs
// happen every few seconds and stay silent.
let showNextListSyncTask = false

// A full stale sweep re-reads every local open PR that the search no longer
// returns. It runs at once when a PR drops out of the search (it was likely
// merged or closed), and otherwise only every few minutes.
const staleSyncIntervalMs = 5 * 60 * 1000

function setSyncerWindowFocused(isFocused: boolean): void {
  tryGetAppRuntime()
    ?.runPromise(
      Effect.flatMap(BackgroundSyncer, (syncer) =>
        syncer.setWindowFocused(isFocused)
      )
    )
    .catch((error) => {
      console.error('Failed to update the syncer focus state:', error)
    })
}

// Sends the pull request list (without details) to the renderer.
async function notifyPullRequestList(): Promise<void> {
  const userLogin = await getUserLogin()

  mainWindow?.webContents.send(ipcChannels.ResourceUpdated, {
    type: 'pull-requests',
    data: loadPullRequestList(userLogin)
  })
}

function shouldRunStaleSync(syncedIds: ReadonlySet<string>): boolean {
  const hasDroppedIds = Array.from(lastSearchSyncedIds).some(
    (id) => !syncedIds.has(id)
  )

  return hasDroppedIds || Date.now() - lastStaleSyncAt > staleSyncIntervalMs
}

interface ListSyncTask {
  complete: () => void
  fail: (message: string) => void
}

const silentListSyncTask: ListSyncTask = {
  complete: () => undefined,
  fail: () => undefined
}

// Starts a footer task for a manual refresh. Timed runs stay silent.
function startListSyncTask(): ListSyncTask {
  if (!showNextListSyncTask) {
    return silentListSyncTask
  }

  showNextListSyncTask = false

  const task = taskManager.createTask('syncPullRequests', {
    message: 'Synchronizing pull requests...'
  })

  taskManager.startTask(task.id)

  return {
    complete: () => taskManager.completeTask(task.id),
    fail: (message) => taskManager.failTask(task.id, message)
  }
}

async function handleListSyncResult(result: SyncResult): Promise<void> {
  if (result.errors.length > 0) {
    console.warn('Sync warnings:', result.errors)
  }

  const runStale = shouldRunStaleSync(result.syncedIds)

  lastSearchSyncedIds = result.syncedIds

  // Rebuilding and sending the list makes the renderer re-render, so only
  // do it when the list actually changed.
  if (result.hasChanges) {
    console.log(`Synced ${result.synced} pull requests`)

    await notifyPullRequestList()
  }

  mainWindow?.webContents.send(ipcChannels.SyncComplete)

  // Stale handling can sleep on rate limits, so it runs on its own
  // in-flight flag and never blocks the main poll cycle.
  if (runStale) {
    runStaleSync().catch((error) => {
      console.error('Failed to run stale sync:', error)
    })
  }

  syncAllPullRequestDetails().catch((error) => {
    console.error('Failed to sync PR details:', error)
  })
}

async function runPullRequestSync(): Promise<void> {
  if (!loadToken()) {
    return
  }

  const task = startListSyncTask()
  const signal = syncSessionSignal()

  reportSyncStatus({ type: 'started' })

  try {
    const result = await getAppRuntime().runPromise(
      syncPullRequests.pipe(
        Effect.tap(() => markListSynced(new Date().toISOString()))
      ),
      { signal }
    )

    task.complete()

    // The renderer treats a successful sync as "the list has loaded", so the
    // new list goes out first; otherwise it would show an empty list for a
    // moment on the very first sync.
    await handleListSyncResult(result)

    reportSyncStatus({ at: Date.now(), type: 'succeeded' })
  } catch (error) {
    task.fail(errorMessageOf(error))
    reportListSyncFailure(error, signal)

    console.error('Failed to sync pull requests:', error)
  }
}

// Sends sync status changes to the footer.
const reportSyncStatus = createSyncStatusReporter((status) => {
  broadcastResourceUpdated({ data: status, type: 'sync-status' })
})

// A run interrupted by signing out isn't a failure worth showing.
function reportListSyncFailure(error: unknown, signal: AbortSignal): void {
  if (signal.aborted) {
    return
  }

  reportSyncStatus({
    at: Date.now(),
    type: 'failed',
    ...describeSyncFailure(error)
  })
}

const listSyncScheduler = new ListSyncScheduler({
  getBudget: () => readBudget('graphql'),
  getWindowState: () => windowStateOf(mainWindow),
  run: runPullRequestSync
})

async function runStaleSync(): Promise<void> {
  if (staleSyncInFlight) {
    return
  }

  staleSyncInFlight = true
  lastStaleSyncAt = Date.now()

  try {
    const runtime = getAppRuntime()
    const staleUpdated = await runtime.runPromise(
      syncStalePullRequests(lastSearchSyncedIds),
      { signal: syncSessionSignal() }
    )

    if (staleUpdated > 0) {
      console.log(`Updated ${staleUpdated} stale pull requests`)

      await notifyPullRequestList()
    }
  } catch (error) {
    console.error('Failed to sync stale pull requests:', error)
  } finally {
    staleSyncInFlight = false
  }
}

// Save database periodically (every 30 seconds). Skipped when nothing was
// written since the last save.
setInterval(() => {
  saveDatabase()
}, 30000)

// Save database before quitting. The shutdown is async because we need to let
// background sync fibers finish before the database is closed, otherwise an
// in-flight Database.use call can fail or corrupt data on the way out.
let isShuttingDown = false

app.on('before-quit', (event) => {
  // A second instance never opened anything, and the cleanup below would
  // delete the running instance's API port and secret files.
  if (isShuttingDown || !hasSingleInstanceLock) {
    return
  }

  // `autoUpdater.quitAndInstall()` also lands here. Its installer runs once
  // this process exits, so the shutdown below finishing with `app.quit()` is
  // all an update needs.
  event.preventDefault()
  isShuttingDown = true
  listSyncScheduler.stop()
  stopUpdates()

  const runtime = tryGetAppRuntime()

  if (!runtime) {
    void shutdownProductAnalytics().finally(() => {
      stopApiServer()
      shutdownTelemetry()
      closeDatabase()
      app.quit()
    })

    return
  }

  stopBackgroundSyncer(runtime)
    .catch((error) => {
      console.error('Failed to stop background syncer:', error)
    })
    .then(() =>
      disposeAppRuntime().catch((error) => {
        console.error('Failed to dispose sync runtime:', error)
      })
    )
    .then(() => shutdownProductAnalytics())
    .finally(() => {
      stopApiServer()
      shutdownTelemetry()
      closeDatabase()
      app.quit()
    })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

// Quit when the parent process (e.g. `electron-forge start`) is killed so
// the Electron window doesn't stay open after Ctrl+C in dev. `app.quit()`
// runs the graceful `before-quit` cleanup; the timeout is a hard fallback
// in case shutdown stalls (e.g. renderer hung after the dev server died).
const handleTerminationSignal = () => {
  app.quit()

  setTimeout(() => {
    process.exit(0)
  }, 2000).unref()
}

process.on('SIGINT', handleTerminationSignal)
process.on('SIGTERM', handleTerminationSignal)
process.on('SIGHUP', handleTerminationSignal)

// In dev, Ctrl+C on `electron-forge start` doesn't always deliver SIGINT to
// the spawned Electron binary, so the window outlives the dev server. Watch
// for the parent process going away (the OS reparents us to PID 1) and exit
// when that happens.
if (!app.isPackaged) {
  const originalParentPid = process.ppid

  setInterval(() => {
    if (process.ppid !== originalParentPid || process.ppid === 1) {
      handleTerminationSignal()
    }
  }, 1000).unref()
}
