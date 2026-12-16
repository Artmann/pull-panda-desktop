import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

import type { ReviewThread } from '@/types/pull-request-details'

import { pullRequestSnapshotReceived } from './pull-request-snapshot-received'
import { baseOf, replaceForPullRequest } from './reuse-unchanged'

export interface ReviewThreadsState {
  items: ReviewThread[]
}

const initialState: ReviewThreadsState = { items: [] }

function setThreadsForPullRequest(
  state: ReviewThreadsState,
  pullRequestId: string,
  items: ReviewThread[]
): void {
  const base = baseOf(state.items)
  const next = replaceForPullRequest(base, pullRequestId, items)

  if (next !== base) {
    state.items = [...next]
  }
}

const reviewThreadsSlice = createSlice({
  name: 'reviewThreads',
  initialState,
  reducers: {
    setAll(state, action: PayloadAction<ReviewThread[]>) {
      state.items = action.payload
    },

    setForPullRequest(
      state,
      action: PayloadAction<{ items: ReviewThread[]; pullRequestId: string }>
    ) {
      setThreadsForPullRequest(
        state,
        action.payload.pullRequestId,
        action.payload.items
      )
    },

    updateResolution(
      state,
      action: PayloadAction<{
        gitHubId: string
        isResolved: boolean
        resolvedByLogin: string | null
      }>
    ) {
      const { gitHubId, isResolved, resolvedByLogin } = action.payload
      const thread = state.items.find((item) => item.gitHubId === gitHubId)

      if (thread) {
        thread.isResolved = isResolved
        thread.resolvedByLogin = resolvedByLogin
      }
    }
  },
  extraReducers: (builder) => {
    builder.addCase(pullRequestSnapshotReceived, (state, action) => {
      setThreadsForPullRequest(
        state,
        action.payload.pullRequestId,
        action.payload.snapshot.reviewThreads
      )
    })
  }
})

export const reviewThreadsActions = reviewThreadsSlice.actions
export default reviewThreadsSlice.reducer
