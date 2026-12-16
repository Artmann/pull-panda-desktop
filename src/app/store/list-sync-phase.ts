import type { PullRequestsState } from './pull-requests-slice'
import type { SyncStatusState } from './sync-status-slice'

// How far the app is with loading the pull request list for this account.
// Empty and "not found" states only mean something once it is `ready`.
export type ListSyncPhase = 'never-synced' | 'ready' | 'syncing-first-time'

interface ListSyncPhaseState {
  pullRequests: PullRequestsState
  syncStatus: SyncStatusState
}

export function selectListSyncPhase(state: ListSyncPhaseState): ListSyncPhase {
  if (state.pullRequests.listSynced) {
    return 'ready'
  }

  return state.syncStatus.kind === 'syncing'
    ? 'syncing-first-time'
    : 'never-synced'
}

// The sync error to show while the list has never loaded, if there is one.
export function selectFirstSyncError(state: ListSyncPhaseState): string | null {
  if (state.pullRequests.listSynced || state.syncStatus.kind !== 'error') {
    return null
  }

  return state.syncStatus.message
}
