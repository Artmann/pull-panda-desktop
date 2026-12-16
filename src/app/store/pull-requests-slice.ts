import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

import type { PullRequest } from '@/types/pull-request'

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
      const index = state.items.findIndex(
        (pullRequest) => pullRequest.id === action.payload.id
      )

      if (index >= 0) {
        if (!isSameRecord(baseOf(state.items)[index], action.payload)) {
          state.items[index] = action.payload
        }
      } else {
        state.items.push(action.payload)
      }
    }
  },
  extraReducers: (builder) => {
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
