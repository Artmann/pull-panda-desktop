import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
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
import { bootstrap, type BootstrapData } from './main/bootstrap'
import { startDatabasePruning } from './main/database-pruning'
import {
  parsePollTokenArguments,
  parseReportingEnabled
} from './main/ipc-arguments'
import { installNavigationGuards } from './main/navigation-guard'
import { installProcessErrorHandlers, runStartup } from './main/process-errors'
import {
  getCachedUserLogin,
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
import { pruneDatabase } from './sync/operations/prune-database'
import {
  forgetSearchedPullRequests,
  getUserLogin,
  initializeSyncOrchestrator,
  notifyDeletedPullRequests,
  requestListSync,
  resetRequestLimits,
  setSyncerWindowFocused,
  startBackgroundSync,
  startSyncing,
  stopBackgroundSyncer,
  stopListSync,
  stopSyncing
} from './sync/orchestrator'
import {
  disposeAppRuntime,
  getAppRuntime,
  initializeAppRuntime,
  tryGetAppRuntime
} from './sync/runtime'
import { BackgroundSyncer } from './sync/services/background-syncer'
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
initializeSyncOrchestrator({ getMainWindow: () => mainWindow })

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

        forgetSearchedPullRequests()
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
    requestListSync()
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
  stopListSync()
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
