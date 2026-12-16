import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createReview } from '@/app/lib/api'
import { createStore } from '@/app/store'
import type { PendingReview } from '@/app/store/pending-reviews-slice'

import { startPendingReview } from './start-pending-review'
import { createPullRequest } from './tasks/__test-helpers__/factories'

vi.mock('@/app/lib/api', () => ({ createReview: vi.fn() }))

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

  it('clears the review, calls onFailure and shows a toast when it fails', async () => {
    vi.mocked(createReview).mockRejectedValue(
      new Error('Failed to start review')
    )

    const store = setup()
    const onFailure = vi.fn()

    startPendingReview({ dispatch: store.dispatch, onFailure, pullRequest })
    await flush()

    expect(store.getState().pendingReviews).toEqual({})
    expect(onFailure).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('Failed to start review')
  })
})
