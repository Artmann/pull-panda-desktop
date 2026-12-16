import { Cause, Runtime } from 'effect'

import type { GitHubTransportError, SyncError } from '../sync/errors'
import type { SyncStatus } from '../types/sync-status'

// A single failed sync is usually a blip (Wi-Fi reconnecting, a GitHub
// hiccup) that the next run fixes, so transient failures only show as an
// error once this many happen in a row.
export const failuresBeforeError = 3

export interface SyncStatusState {
  consecutiveFailures: number
  error: { message: string; since: number } | null
  lastSyncedAt: number | null
  pausedUntil: number | null
  signedIn: boolean
  syncing: boolean
}

export type SyncStatusEvent =
  | { at: number; message: string; transient: boolean; type: 'failed' }
  | { type: 'pauseChanged'; until: number | null }
  | { type: 'signedIn' }
  | { type: 'signedOut' }
  | { type: 'started' }
  | { at: number; type: 'succeeded' }

export const initialSyncStatusState: SyncStatusState = {
  consecutiveFailures: 0,
  error: null,
  lastSyncedAt: null,
  pausedUntil: null,
  signedIn: false,
  syncing: false
}

function reduceFailure(
  state: SyncStatusState,
  event: Extract<SyncStatusEvent, { type: 'failed' }>
): SyncStatusState {
  const consecutiveFailures = state.consecutiveFailures + 1
  const showsError =
    !event.transient || consecutiveFailures >= failuresBeforeError

  return {
    ...state,
    consecutiveFailures,
    error: showsError
      ? { message: event.message, since: state.error?.since ?? event.at }
      : state.error,
    syncing: false
  }
}

export function reduceSyncStatus(
  state: SyncStatusState,
  event: SyncStatusEvent
): SyncStatusState {
  switch (event.type) {
    case 'failed':
      return reduceFailure(state, event)

    case 'pauseChanged':
      return { ...state, pausedUntil: event.until }

    // A new session starts clean: failures reported while signed out (a run
    // that was already in flight when the token was rejected) and failures
    // from the previous account must not count towards this one.
    case 'signedIn':
      return state.signedIn
        ? state
        : { ...initialSyncStatusState, signedIn: true }

    case 'signedOut':
      return initialSyncStatusState

    case 'started':
      return { ...state, syncing: true }

    case 'succeeded':
      return {
        ...state,
        consecutiveFailures: 0,
        error: null,
        lastSyncedAt: event.at,
        syncing: false
      }
  }
}

// The one place the footer's status comes from. A rate-limit pause wins
// over everything while signed in, because nothing syncs until it ends; an
// error wins over a background run starting so the footer doesn't flicker
// every few seconds while the problem persists.
export function deriveSyncStatus(
  state: SyncStatusState,
  now: number
): SyncStatus {
  if (!state.signedIn) {
    return { kind: 'signedOut' }
  }

  if (state.pausedUntil !== null && state.pausedUntil > now) {
    return { kind: 'backoff', reason: 'rate-limit', until: state.pausedUntil }
  }

  if (state.error) {
    return { kind: 'error', lastSyncedAt: state.lastSyncedAt, ...state.error }
  }

  if (state.syncing) {
    return { kind: 'syncing', lastSyncedAt: state.lastSyncedAt }
  }

  return { kind: 'idle', lastSyncedAt: state.lastSyncedAt }
}

function isSyncError(error: unknown): error is SyncError {
  return typeof error === 'object' && error !== null && '_tag' in error
}

interface SyncFailure {
  message: string
  transient: boolean
}

const deniedAccess = (error: { message: string }): SyncFailure => ({
  message: `GitHub denied access: ${error.message}`,
  transient: false
})

const signInAgain = (): SyncFailure => ({
  message: 'Sign in to GitHub again.',
  transient: false
})

const rateLimited = (): SyncFailure => ({
  message: 'GitHub rate limit reached.',
  transient: true
})

type GitHubErrorTag = GitHubTransportError['_tag']

// One entry per GitHub error, so adding an error type without deciding how
// the footer shows it fails to compile.
const gitHubFailures: {
  [Tag in GitHubErrorTag]: (
    error: Extract<GitHubTransportError, { _tag: Tag }>
  ) => SyncFailure
} = {
  ForbiddenError: deniedAccess,
  GraphQLError: (error) => ({
    message: `GitHub reported an error: ${error.errors[0]?.message ?? 'unknown error'}`,
    transient: false
  }),
  HttpError: (error) => ({
    message: `GitHub responded with an error (HTTP ${error.status}).`,
    transient: error.status >= 500 || error.status === 408
  }),
  MissingTokenError: signInAgain,
  NetworkError: () => ({
    message: "Can't reach GitHub. Check your internet connection.",
    transient: true
  }),
  NotFoundError: (error) => ({
    message: `GitHub couldn't find ${error.route}.`,
    transient: false
  }),
  PermissionError: deniedAccess,
  PrimaryRateLimitError: rateLimited,
  SecondaryRateLimitError: rateLimited,
  SchemaDecodeError: () => ({
    message: 'GitHub returned a response Pull Panda could not read.',
    transient: false
  }),
  UnauthenticatedError: signInAgain
}

function describeGitHubError(error: GitHubTransportError): SyncFailure {
  // TypeScript can't correlate the tag with the matching entry's parameter.
  const describe = gitHubFailures[error._tag] as (
    error: GitHubTransportError
  ) => SyncFailure

  return describe(error)
}

function describeTaggedError(error: SyncError): SyncFailure {
  switch (error._tag) {
    case 'DatabaseNotInitializedError':
      return { message: 'The local database is not ready.', transient: false }

    case 'DatabaseQueryError':
      return {
        message: "Couldn't save to the local database.",
        transient: true
      }

    case 'SyncDetailFailedError':
    case 'SyncHydrationFailedError':
    case 'SyncProbeFailedError':
      return describeSyncFailure(error.cause)

    default:
      return describeGitHubError(error)
  }
}

// Turns a failed sync into a message for the footer and whether retrying on
// its own is likely to fix it. Accepts the rejection from `runPromise`, which
// wraps the typed error. Errors that aren't from the sync layer are treated as
// transient.
export function describeSyncFailure(error: unknown): SyncFailure {
  if (Runtime.isFiberFailure(error)) {
    return describeSyncFailure(Cause.squash(error[Runtime.FiberFailureCauseId]))
  }

  if (isSyncError(error)) {
    return describeTaggedError(error)
  }

  return {
    message: error instanceof Error ? error.message : 'Sync failed.',
    transient: true
  }
}

// Keeps the status state and tells `send` whenever the status it derives
// changes. The outcome of every sync run is sent even when unchanged, so a
// renderer that missed an update (it loads after the first sync starts)
// catches up within one sync cycle.
export function createSyncStatusReporter(
  send: (status: SyncStatus) => void,
  now: () => number = Date.now
): (event: SyncStatusEvent) => void {
  let state = initialSyncStatusState
  let lastSent = ''

  return (event) => {
    state = reduceSyncStatus(state, event)

    const status = deriveSyncStatus(state, now())
    const serialized = JSON.stringify(status)

    const isOutcome = event.type === 'failed' || event.type === 'succeeded'

    if (isOutcome || serialized !== lastSent) {
      lastSent = serialized
      send(status)
    }
  }
}
