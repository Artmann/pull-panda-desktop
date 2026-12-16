import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

import type { PullRequest } from '@/types/pull-request'

import { pullRequestSnapshotReceived } from './pull-request-snapshot-received'
import { baseOf, isSameRecord, reuseUnchanged } from './reuse-unchanged'
import { syncStatusActions } from './sync-status-slice'

export interface PullRequestsState {
  items: PullRequest[]
  // Whether the list has finished syncing from GitHub at least once for this
  // account. Until then an empty list means "not loaded yet", not "nothing
  // open".
  listSynced: boolean
}

const initialState: PullRequestsState = {
  items: [],
  listSynced: false
}

function upsertPullRequest(
  state: PullRequestsState,
  pullRequest: PullRequest
): void {
  const index = state.items.findIndex((item) => item.id === pullRequest.id)

  if (index === -1) {
    state.items.push(pullRequest)

    return
  }

  if (!isSameRecord(baseOf(state.items)[index], pullRequest)) {
    state.items[index] = pullRequest
  }
}

const pullRequestsSlice = createSlice({
  name: 'pullRequests',
  initialState,
  reducers: {
    // Changes only the given fields, so concurrent mutations of other fields
    // on the same pull request are not undone.
    patchPullRequest(
      state,
      action: PayloadAction<{ changes: Partial<PullRequest>; id: string }>
    ) {
      const pullRequest = state.items.find(
        (item) => item.id === action.payload.id
      )

      if (pullRequest) {
        Object.assign(pullRequest, action.payload.changes)
      }
    },

    // Keeps unchanged pull requests, and the list itself when nothing
    // changed, so a routine sync doesn't re-render every row.
    setItems(state, action: PayloadAction<PullRequest[]>) {
      const base = baseOf(state.items)
      const next = reuseUnchanged(base, action.payload)

      if (next !== base) {
        state.items = [...next]
      }

      state.listSynced = true
    },

    upsertItem(state, action: PayloadAction<PullRequest>) {
      upsertPullRequest(state, action.payload)
    }
  },
  extraReducers: (builder) => {
    builder.addCase(pullRequestSnapshotReceived, (state, action) => {
      const { pullRequest } = action.payload.snapshot

      if (pullRequest) {
        upsertPullRequest(state, pullRequest)
      }
    })

    // The main process reports a successful sync only after it has sent the
    // list, so an idle status with a sync time means the list is loaded even
    // when it was empty and no list was sent.
    builder.addCase(syncStatusActions.setStatus, (state, action) => {
      if (action.payload.kind === 'idle' && action.payload.lastSyncedAt) {
        state.listSynced = true
      }
    })
  }
})

export const pullRequestsActions = pullRequestsSlice.actions

export default pullRequestsSlice.reducer
