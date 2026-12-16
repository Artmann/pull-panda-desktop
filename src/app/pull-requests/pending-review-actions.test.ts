/**
 * @vitest-environment jsdom
 */
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { deleteReview } from '@/app/lib/api'
import { createStore } from '@/app/store'
import { pendingReviewCommentsActions } from '@/app/store/pending-review-comments-slice'
import {
  pendingReviewsActions,
  type PendingReview
} from '@/app/store/pending-reviews-slice'

import { cancelPendingReview } from './pending-review-actions'
import { createPullRequest } from './tasks/__test-helpers__/factories'

vi.mock('@/app/lib/api', () => ({
  deleteReview: vi.fn(),
  submitReview: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() }
}))

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const pullRequest = createPullRequest()
const comment = {
  body: 'Rename this',
  id: 'temp-1',
  line: 3,
  path: 'src/index.ts',
  side: 'RIGHT' as const
}

function setup(gitHubNumericId: number) {
  const review = {
    authorAvatarUrl: null,
    authorLogin: 'alice',
    body: null,
    gitHubId: 'PRR_1',
    gitHubNumericId,
    id: 'review-1',
    isCollapsed: false,
    pullRequestId: 'pr-1',
    state: 'PENDING'
  } as PendingReview
  const store = createStore({
    pullRequests: { initialized: true, items: [pullRequest] }
  } as never)

  store.dispatch(
    pendingReviewsActions.setReview({ pullRequestId: 'pr-1', review })
  )
  store.dispatch(
    pendingReviewCommentsActions.addComment({ comment, pullRequestId: 'pr-1' })
  )

  const cancel = () =>
    cancelPendingReview({
      clearBody: vi.fn(),
      dispatch: store.dispatch,
      pendingComments: [comment],
      pendingReview: review,
      pullRequest,
      restoreBody: vi.fn(),
      reviewBody: ''
    })

  return { cancel, review, store }
}

const storedComments = () =>
  JSON.parse(localStorage.getItem('pull-panda-pending-review-comments') ?? '{}')

describe('cancelPendingReview', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
  })

  it('clears the pending comments straight away', () => {
    vi.mocked(deleteReview).mockReturnValue(new Promise(() => undefined))

    const { cancel, store } = setup(42)

    cancel()

    expect(store.getState().pendingReviewComments).toEqual({})
    expect(storedComments()).toEqual({})
  })

  it('restores the review and its comments when GitHub refuses', async () => {
    vi.mocked(deleteReview).mockRejectedValue(
      new Error('Failed to cancel review')
    )

    const { cancel, review, store } = setup(42)

    cancel()
    await flush()

    expect(store.getState().pendingReviews).toEqual({ 'pr-1': review })
    expect(store.getState().pendingReviewComments).toEqual({
      'pr-1': [comment]
    })
    expect(storedComments()).toEqual({ 'pr-1': [comment] })
    expect(toast.error).toHaveBeenCalledWith('Failed to cancel review')
  })

  it('clears the comments of a review that never reached GitHub', () => {
    const { cancel, store } = setup(0)

    cancel()

    expect(deleteReview).not.toHaveBeenCalled()
    expect(store.getState().pendingReviews).toEqual({})
    expect(store.getState().pendingReviewComments).toEqual({})
  })
})
