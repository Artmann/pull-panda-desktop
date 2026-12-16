import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

import type { PullRequest } from '@/types/pull-request'

export interface PullRequestsState {
  initialized: boolean
  items: PullRequest[]
}

const initialState: PullRequestsState = {
  initialized: false,
  items: []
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

    setItems(state, action: PayloadAction<PullRequest[]>) {
      state.initialized = true
      state.items = action.payload
    },

    upsertItem(state, action: PayloadAction<PullRequest>) {
      const index = state.items.findIndex(
        (pullRequest) => pullRequest.id === action.payload.id
      )

      if (index >= 0) {
        state.items[index] = action.payload
      } else {
        state.items.push(action.payload)
      }
    }
  }
})

export const pullRequestsActions = pullRequestsSlice.actions

export default pullRequestsSlice.reducer
