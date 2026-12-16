import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

import type { Comment } from '@/types/pull-request-details'

import { pullRequestSnapshotReceived } from './pull-request-snapshot-received'
import { baseOf, replaceForPullRequest } from './reuse-unchanged'

export interface CommentsState {
  items: Comment[]
}

const initialState: CommentsState = { items: [] }

function setCommentsForPullRequest(
  state: CommentsState,
  pullRequestId: string,
  items: Comment[]
): void {
  const base = baseOf(state.items)

  // Preserve optimistic comments (temp- prefixed IDs).
  const optimisticComments = base.filter(
    (item) =>
      item.pullRequestId === pullRequestId && item.id.startsWith('temp-')
  )

  const next = replaceForPullRequest(base, pullRequestId, [
    ...items,
    ...optimisticComments
  ])

  if (next !== base) {
    state.items = [...next]
  }
}

const commentsSlice = createSlice({
  name: 'comments',
  initialState,
  reducers: {
    addComment(
      state,
      action: PayloadAction<{ comment: Comment; pullRequestId: string }>
    ) {
      state.items.push(action.payload.comment)
    },

    removeComment(
      state,
      action: PayloadAction<{ commentId: string; pullRequestId: string }>
    ) {
      state.items = state.items.filter(
        (item) => item.id !== action.payload.commentId
      )
    },

    // Swaps an optimistic placeholder for the comment the server created. A
    // sync may already have delivered the real comment, so any copy of it is
    // dropped first to avoid showing it twice.
    replaceComment(
      state,
      action: PayloadAction<{ comment: Comment; tempId: string }>
    ) {
      const { comment, tempId } = action.payload
      const items = state.items.filter((item) => item.id !== comment.id)
      const index = items.findIndex((item) => item.id === tempId)

      if (index === -1) {
        items.push(comment)
      } else {
        items[index] = comment
      }

      state.items = items
    },

    setAll(state, action: PayloadAction<Comment[]>) {
      state.items = action.payload
    },

    updateComment(state, action: PayloadAction<Comment>) {
      const index = state.items.findIndex(
        (item) => item.id === action.payload.id
      )

      if (index !== -1) {
        state.items[index] = action.payload
      }
    },

    setForPullRequest(
      state,
      action: PayloadAction<{ items: Comment[]; pullRequestId: string }>
    ) {
      setCommentsForPullRequest(
        state,
        action.payload.pullRequestId,
        action.payload.items
      )
    }
  },
  extraReducers: (builder) => {
    builder.addCase(pullRequestSnapshotReceived, (state, action) => {
      setCommentsForPullRequest(
        state,
        action.payload.pullRequestId,
        action.payload.snapshot.comments
      )
    })
  }
})

export const commentsActions = commentsSlice.actions
export default commentsSlice.reducer

export function createOptimisticComment(params: {
  body: string
  gitHubReviewThreadId?: string
  parentCommentGitHubId?: string
  pullRequestId: string
  userAvatarUrl: string
  userLogin: string
}): Comment {
  const tempId = `temp-${crypto.randomUUID()}`

  return {
    body: params.body,
    bodyHtml: null,
    commitId: null,
    diffHunk: null,
    gitHubCreatedAt: new Date().toISOString(),
    gitHubId: tempId,
    gitHubNumericId: null,
    gitHubReviewId: null,
    gitHubReviewThreadId: params.gitHubReviewThreadId ?? null,
    gitHubUpdatedAt: null,
    id: tempId,
    line: null,
    originalCommitId: null,
    originalLine: null,
    parentCommentGitHubId: params.parentCommentGitHubId ?? null,
    path: null,
    pullRequestId: params.pullRequestId,
    reviewId: null,
    syncedAt: new Date().toISOString(),
    url: null,
    userAvatarUrl: params.userAvatarUrl,
    userLogin: params.userLogin
  }
}
