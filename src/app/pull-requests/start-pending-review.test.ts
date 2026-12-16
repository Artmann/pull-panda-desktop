import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createReview, deleteReview } from '@/app/lib/api'
import { createStore } from '@/app/store'
import {
  pendingReviewCommentsActions,
  type PendingReviewComment
} from '@/app/store/pending-review-comments-slice'
import type { PendingReview } from '@/app/store/pending-reviews-slice'

import { cancelPendingReview } from './pending-review-actions'
import {
  queueCommentForReviewStart,
  startPendingReview
} from './start-pending-review'
import { createPullRequest } from './tasks/__test-helpers__/factories'

vi.mock('@/app/lib/api', () => ({
  createReview: vi.fn(),
  deleteReview: vi.fn(),
  submitReview: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() }
}))

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const pullRequest = createPullRequest()

function setup() {
  return createStore({
    pullRequests: { initialized: true, items: [pullRequest] }
  } as never)
}

describe('startPendingReview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows the review straight away and stores the one GitHub created', async () => {
    const created = {
      authorAvatarUrl: null,
      authorLogin: 'alice',
      body: null,
      gitHubId: 'PRR_1',
      gitHubNumericId: 42,
      id: 'review-1',
      isCollapsed: true,
      pullRequestId: 'pr-1',
      state: 'PENDING'
    } as PendingReview

    vi.mocked(createReview).mockResolvedValue(created)

    const store = setup()

    startPendingReview({ dispatch: store.dispatch, pullRequest })

    expect(store.getState().pendingReviews['pr-1']).toEqual(
      expect.objectContaining({ gitHubNumericId: 0, state: 'PENDING' })
    )

    await flush()

    expect(store.getState().pendingReviews).toEqual({
      'pr-1': { ...created, isCollapsed: false }
    })
  })

  it('takes out every comment added while starting and restores their drafts when it fails', async () => {
    vi.mocked(createReview).mockRejectedValue(
      new Error('Failed to start review')
    )

    const store = setup()

    addComment(store, firstComment)
    startPendingReview({ dispatch: store.dispatch, pullRequest })
    queueCommentForReviewStart('pr-1', firstComment)
    addComment(store, secondComment)
    queueCommentForReviewStart('pr-1', secondComment)
    await flush()

    expect({
      comments: store.getState().pendingReviewComments,
      drafts: store.getState().drafts,
      reviews: store.getState().pendingReviews
    }).toEqual({
      comments: {},
      drafts: {
        'draft-inline:pr-1:src/a.ts:3:RIGHT': 'First',
        'draft-inline:pr-1:src/b.ts:7:LEFT': 'Second'
      },
      reviews: {}
    })
    expect(toast.error).toHaveBeenCalledWith('Failed to start review')
  })

  it('deletes the review once GitHub creates it when it was cancelled while starting', async () => {
    let resolveCreate: (review: PendingReview) => void = () => undefined

    vi.mocked(createReview).mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve
      })
    )
    vi.mocked(deleteReview).mockResolvedValue(undefined)

    const store = setup()

    addComment(store, firstComment)
    startPendingReview({ dispatch: store.dispatch, pullRequest })
    queueCommentForReviewStart('pr-1', firstComment)
    cancel(store)
    resolveCreate(createdReview)
    await flush()

    expect({
      comments: store.getState().pendingReviewComments,
      drafts: store.getState().drafts,
      reviews: store.getState().pendingReviews
    }).toEqual({ comments: {}, drafts: {}, reviews: {} })
    expect(deleteReview).toHaveBeenCalledWith({
      owner: pullRequest.repositoryOwner,
      pullNumber: pullRequest.number,
      repo: pullRequest.repositoryName,
      reviewId: 42
    })
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('stays quiet when a review cancelled while starting fails to start', async () => {
    let rejectCreate: (error: Error) => void = () => undefined

    vi.mocked(createReview).mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectCreate = reject
      })
    )

    const store = setup()

    addComment(store, firstComment)
    startPendingReview({ dispatch: store.dispatch, pullRequest })
    queueCommentForReviewStart('pr-1', firstComment)
    cancel(store)
    rejectCreate(new Error('Failed to start review'))
    await flush()

    expect({
      comments: store.getState().pendingReviewComments,
      drafts: store.getState().drafts,
      reviews: store.getState().pendingReviews
    }).toEqual({ comments: {}, drafts: {}, reviews: {} })
    expect(deleteReview).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })
})

const createdReview = {
  authorAvatarUrl: null,
  authorLogin: 'alice',
  body: null,
  gitHubId: 'PRR_1',
  gitHubNumericId: 42,
  id: 'review-1',
  isCollapsed: true,
  pullRequestId: 'pr-1',
  state: 'PENDING'
} as PendingReview

const firstComment: PendingReviewComment = {
  body: 'First',
  id: 'temp-1',
  line: 3,
  path: 'src/a.ts',
  side: 'RIGHT'
}

const secondComment: PendingReviewComment = {
  body: 'Second',
  id: 'temp-2',
  line: 7,
  path: 'src/b.ts',
  side: 'LEFT'
}

function addComment(
  store: ReturnType<typeof setup>,
  comment: PendingReviewComment
): void {
  store.dispatch(
    pendingReviewCommentsActions.addComment({ comment, pullRequestId: 'pr-1' })
  )
}

function cancel(store: ReturnType<typeof setup>): void {
  const state = store.getState()

  cancelPendingReview({
    clearBody: () => undefined,
    dispatch: store.dispatch,
    pendingComments: state.pendingReviewComments['pr-1'] ?? [],
    pendingReview: state.pendingReviews['pr-1'],
    pullRequest,
    restoreBody: () => undefined,
    reviewBody: ''
  })
}
