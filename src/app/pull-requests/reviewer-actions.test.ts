import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createStore } from '@/app/store'
import type {
  PullRequest,
  PullRequestRequestedReviewer
} from '@/types/pull-request'

import { setReviewerRequested } from './reviewer-actions'
import { createPullRequest } from './tasks/__test-helpers__/factories'

const api = vi.hoisted(() => ({
  removeReviewers: vi.fn(),
  requestReviewers: vi.fn()
}))

vi.mock('@/app/lib/api', () => api)

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() }
}))

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const alice = { avatarUrl: 'https://example.com/alice.png', login: 'alice' }
const bob = { avatarUrl: 'https://example.com/bob.png', login: 'bob' }

interface Pending {
  reject: (error: Error) => void
  resolve: (reviewers: PullRequestRequestedReviewer[]) => void
}

function setup() {
  const pullRequest = createPullRequest({ requestedReviewers: [] })
  const store = createStore({
    checks: { items: [] },
    comments: { items: [] },
    commits: { items: [] },
    modifiedFiles: { items: [] },
    pullRequests: { initialized: true, items: [pullRequest] },
    reactions: { items: [] },
    reviews: { items: [] },
    reviewThreads: { items: [] }
  })
  const pending: Pending[] = []

  const respond = () =>
    new Promise<PullRequest>((resolve, reject) => {
      pending.push({
        reject,
        resolve: (requestedReviewers) =>
          resolve({ ...pullRequest, requestedReviewers })
      })
    })

  api.removeReviewers.mockImplementation(respond)
  api.requestReviewers.mockImplementation(respond)

  const set = (reviewer: PullRequestRequestedReviewer, requested: boolean) =>
    setReviewerRequested({
      pullRequestId: pullRequest.id,
      requested,
      reviewer,
      store
    })

  const reviewers = () =>
    store.getState().pullRequests.items[0]?.requestedReviewers

  return { pending, reviewers, set }
}

describe('setReviewerRequested', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('sends a second reviewer after the first and never flicks back', async () => {
    const { pending, reviewers, set } = setup()

    set(alice, true)
    set(bob, true)

    expect(reviewers()).toEqual([alice, bob])
    expect(api.requestReviewers.mock.calls).toEqual([
      [{ logins: ['alice'], pullRequestId: 'pr-1' }]
    ])

    pending[0].resolve([alice])
    await flush()

    expect(reviewers()).toEqual([alice, bob])
    expect(api.requestReviewers.mock.calls).toEqual([
      [{ logins: ['alice'], pullRequestId: 'pr-1' }],
      [{ logins: ['bob'], pullRequestId: 'pr-1' }]
    ])

    pending[1].resolve([alice, bob])
    await flush()

    expect(reviewers()).toEqual([alice, bob])
  })

  it('removes a reviewer that was added while the add was in flight', async () => {
    const { pending, reviewers, set } = setup()

    set(alice, true)
    set(alice, false)

    expect(reviewers()).toEqual([])

    pending[0].resolve([alice])
    await flush()

    expect(reviewers()).toEqual([])
    expect(api.removeReviewers.mock.calls).toEqual([
      [{ logins: ['alice'], pullRequestId: 'pr-1' }]
    ])

    pending[1].resolve([])
    await flush()

    expect(reviewers()).toEqual([])
  })

  it('keeps the confirmed reviewers when a later change fails', async () => {
    const { pending, reviewers, set } = setup()

    set(alice, true)
    set(bob, true)

    pending[0].resolve([alice])
    await flush()

    pending[1].reject(new Error('Failed to request reviewers'))
    await flush()

    expect(reviewers()).toEqual([alice])
    expect(toast.error).toHaveBeenCalledWith('Failed to request reviewers')
  })

  it('rolls back to the reviewers from before the burst when the first change fails', async () => {
    const { pending, reviewers, set } = setup()

    set(alice, true)
    pending[0].reject(new Error('Failed to request reviewers'))
    await flush()

    expect(reviewers()).toEqual([])
  })
})
