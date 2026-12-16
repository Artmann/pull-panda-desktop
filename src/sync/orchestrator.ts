import { type BrowserWindow, powerMonitor } from 'electron'
import { Effect } from 'effect'

import { getDatabase } from '../database'
import { ipcChannels } from '../lib/ipc/channels'
import { getCurrentUser } from '../main/api/operations/auth'
import { loadPullRequestList } from '../main/bootstrap'
import {
  type DetailSyncCandidate,
  loadDetailSyncCandidates
} from '../main/detail-sync-candidates'
import {
  ListSyncScheduler,
  type RateLimitBudget,
  windowStateOf
} from '../main/list-sync-scheduler'
import { isSessionExpired, onSessionExpired } from '../main/session-expiry'
import {
  broadcastResourceUpdated,
  getCachedUserLogin,
  sendPullRequestResourceEvents,
  setCachedUserLogin
} from '../main/send-resource-events'
import {
  createSyncStatusReporter,
  describeSyncFailure
} from '../main/sync-status'
import { setManualSyncHandler } from '../main/sync-requests'
import {
  endSyncSession,
  runInBatches,
  syncSessionSignal
} from '../main/sync-session'
import { taskManager } from '../main/task-manager'
import { loadToken } from '../auth'
import type { RequestKind } from './errors'
import { deletePullRequestData } from './operations/delete-pull-request'
import { markListSynced } from './operations/list-sync-state'
import { syncPullRequestDetails } from './operations/sync-pull-request-details'
import {
  syncPullRequests,
  syncStalePullRequests
} from './operations/sync-pull-requests'
import {
  getAppRuntime,
  type initializeAppRuntime,
  tryGetAppRuntime
} from './runtime'
import type { SyncResult } from './schemas/domain'
import { BackgroundSyncer } from './services/background-syncer'
import { RateLimitTracker } from './services/rate-limit-tracker'
import { RequestBroker } from './services/request-broker'

// Sync orchestration for the main process: the list sync scheduler, the
// stale sweep, batched detail syncs and the background syncer's lifecycle.
// main.ts wires it to the window and calls start and stop.

let getMainWindow: () => BrowserWindow | null = () => null

// Tells the orchestrator where to send sync results. Call before anything
// else here runs.
export function initializeSyncOrchestrator(options: {
  getMainWindow: () => BrowserWindow | null
}): void {
  getMainWindow = options.getMainWindow
}

// Forgets which pull requests the last search returned, so the next account
// starts its stale sweep from scratch.
export function forgetSearchedPullRequests(): void {
  lastSearchSyncedIds = new Set()
  lastStaleSyncAt = 0
}

// Asks the list sync scheduler for a sync as soon as possible.
export function requestListSync(): void {
  listSyncScheduler.requestSync()
}

export function stopListSync(): void {
  listSyncScheduler.stop()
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
  const mainWindow = getMainWindow()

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
export async function notifyDeletedPullRequests(
  deletedPullRequestIds: string[]
): Promise<void> {
  if (deletedPullRequestIds.length === 0 || !getMainWindow()) {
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
export async function getUserLogin(): Promise<string | undefined> {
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

// Start the background syncer fiber via the runtime, then start the list sync
// scheduler, which runs its first sync right away.
export async function startBackgroundSync(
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
export async function startSyncing(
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
export function stopBackgroundSyncer(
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
export async function stopSyncing(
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
export function resetRequestLimits(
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

  getMainWindow()?.webContents.send(ipcChannels.AuthSessionExpired)
}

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

export function setSyncerWindowFocused(isFocused: boolean): void {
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

  getMainWindow()?.webContents.send(ipcChannels.ResourceUpdated, {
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

  getMainWindow()?.webContents.send(ipcChannels.SyncComplete)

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
  getWindowState: () => windowStateOf(getMainWindow()),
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
