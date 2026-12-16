import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

import { pullRequestSnapshotReceived } from './pull-request-snapshot-received'
import { baseOf, isSameRecord } from './reuse-unchanged'

export interface PendingReview {
  authorAvatarUrl: string | null
  authorLogin: string | null
  body: string | null
  gitHubId: string
  gitHubNumericId: number | null
  id: string
  isCollapsed: boolean
  pullRequestId: string
  state: string
}

export interface PendingReviewsState {
  [pullRequestId: string]: PendingReview | undefined
}

const initialState: PendingReviewsState = {}

export function createOptimisticReview(pullRequestId: string): PendingReview {
  const tempId = `temp-${crypto.randomUUID()}`

  return {
    authorAvatarUrl: null,
    authorLogin: null,
    body: null,
    gitHubId: tempId,
    gitHubNumericId: 0,
    id: tempId,
    isCollapsed: false,
    pullRequestId,
    state: 'PENDING'
  }
}

// Stores a synced pending review, keeping whether the user collapsed it.
function setPendingReview(
  state: PendingReviewsState,
  pullRequestId: string,
  incoming: PendingReview
): void {
  const existing = baseOf(state)[pullRequestId]

  const review = {
    ...incoming,
    isCollapsed: existing ? existing.isCollapsed : incoming.isCollapsed
  }

  if (!isSameRecord(existing, review)) {
    state[pullRequestId] = review
  }
}

const pendingReviewsSlice = createSlice({
  name: 'pendingReviews',
  initialState,
  reducers: {
    clearReview(state, action: PayloadAction<{ pullRequestId: string }>) {
      delete state[action.payload.pullRequestId]
    },

    setAll(_state, action: PayloadAction<PendingReviewsState>) {
      return action.payload
    },

    setCollapsed(
      state,
      action: PayloadAction<{ collapsed: boolean; pullRequestId: string }>
    ) {
      const review = state[action.payload.pullRequestId]

      if (!review) {
        return
      }

      review.isCollapsed = action.payload.collapsed
    },

    setReview(
      state,
      action: PayloadAction<{ pullRequestId: string; review: PendingReview }>
    ) {
      setPendingReview(
        state,
        action.payload.pullRequestId,
        action.payload.review
      )
    }
  },
  extraReducers: (builder) => {
    builder.addCase(pullRequestSnapshotReceived, (state, action) => {
      const { pullRequestId, snapshot } = action.payload

      if (snapshot.pendingReview === undefined) {
        return
      }

      if (snapshot.pendingReview) {
        setPendingReview(state, pullRequestId, snapshot.pendingReview)
      } else {
        delete state[pullRequestId]
      }
    })
  }
})

export const pendingReviewsActions = pendingReviewsSlice.actions

export default pendingReviewsSlice.reducer
