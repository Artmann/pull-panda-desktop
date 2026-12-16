import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  pendingFields,
  registerPendingFields
} from '@/app/lib/mutations/pending-fields'
import { closePullRequest } from '@/app/pull-requests/pull-request-actions'
import { createPullRequest } from '@/app/pull-requests/tasks/__test-helpers__/factories'
import type { PendingReview } from '@/app/store/pending-reviews-slice'
import type { PullRequest } from '@/types/pull-request'
import type { Comment, ReviewThread } from '@/types/pull-request-details'

import { createStore, type RootState } from '.'
import { keepPendingEdits } from './pending-edits'
import { resourceEventToAction } from './resource-event-to-action'

const api = vi.hoisted(() => ({ updatePullRequest: vi.fn() }))

vi.mock('@/app/lib/api', () => api)

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() }
}))

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const pullRequest = { body: '- [x] Ship it', id: 'pr_1' } as PullRequest
const comment = { body: '- [x] Reply', id: 'c_1' } as Comment
const review = { gitHubId: 'PRR_1', id: 'review-1' } as PendingReview
const thread = {
  gitHubId: 'RT_1',
  isResolved: true,
  resolvedByLogin: 'octocat'
} as ReviewThread

const state = {
  comments: { items: [comment] },
  pendingReviews: { pr_1: review },
  pullRequests: { items: [pullRequest] },
  reviewThreads: { items: [thread] }
} as unknown as RootState

describe('keepPendingEdits', () => {
  const releases: Array<() => void> = []

  const markPending = (...fields: Parameters<typeof registerPendingFields>) =>
    releases.push(registerPendingFields(...fields))

  afterEach(() => {
    for (const release of releases.splice(0)) {
      release()
    }
  })

  it('keeps the local value of a pull request field that is still saving', () => {
    markPending([pendingFields.pullRequest('pr_1', 'body')])

    const event = keepPendingEdits(
      {
        data: { ...pullRequest, body: '- [ ] Ship it', title: 'New title' },
        pullRequestId: 'pr_1',
        type: 'pull-request'
      },
      state
    )

    expect(event).toEqual({
      data: { ...pullRequest, body: '- [x] Ship it', title: 'New title' },
      pullRequestId: 'pr_1',
      type: 'pull-request'
    })
  })

  it('keeps the local body of a comment that is still saving', () => {
    markPending([pendingFields.comment('c_1', 'body')])

    const other = { body: 'Other', id: 'c_2' } as Comment

    const event = keepPendingEdits(
      {
        data: [{ ...comment, body: '- [ ] Reply' }, other],
        pullRequestId: 'pr_1',
        type: 'comments'
      },
      state
    )

    expect(event).toEqual({
      data: [comment, other],
      pullRequestId: 'pr_1',
      type: 'comments'
    })
  })

  it('keeps the local resolution of a thread that is still saving', () => {
    markPending([
      pendingFields.reviewThread('RT_1', 'isResolved'),
      pendingFields.reviewThread('RT_1', 'resolvedByLogin')
    ])

    const event = keepPendingEdits(
      {
        data: [{ ...thread, isResolved: false, resolvedByLogin: null }],
        pullRequestId: 'pr_1',
        type: 'review-threads'
      },
      state
    )

    expect(event).toEqual({
      data: [thread],
      pullRequestId: 'pr_1',
      type: 'review-threads'
    })
  })

  it('keeps the local pending review while it is being created or deleted', () => {
    markPending([pendingFields.pendingReview('pr_1')])

    expect(
      keepPendingEdits(
        { data: null, pullRequestId: 'pr_1', type: 'pending-review' },
        state
      )
    ).toEqual({ data: review, pullRequestId: 'pr_1', type: 'pending-review' })

    expect(
      keepPendingEdits(
        { data: review, pullRequestId: 'pr_2', type: 'pending-review' },
        state
      )
    ).toEqual({ data: review, pullRequestId: 'pr_2', type: 'pending-review' })
  })

  it('keeps every saving field inside a pull request snapshot', () => {
    markPending([
      pendingFields.pullRequest('pr_1', 'body'),
      pendingFields.comment('c_1', 'body'),
      pendingFields.reviewThread('RT_1', 'isResolved'),
      pendingFields.reviewThread('RT_1', 'resolvedByLogin'),
      pendingFields.pendingReview('pr_1')
    ])

    const event = keepPendingEdits(
      {
        data: {
          checks: [],
          comments: [{ ...comment, body: '- [ ] Reply' }],
          commits: [],
          files: [],
          pendingReview: null,
          pullRequest: { ...pullRequest, body: '- [ ] Ship it' },
          reactions: [],
          reviews: [],
          reviewThreads: [
            { ...thread, isResolved: false, resolvedByLogin: null }
          ]
        },
        pullRequestId: 'pr_1',
        type: 'pull-request-snapshot'
      },
      state
    )

    expect(event).toEqual({
      data: {
        checks: [],
        comments: [comment],
        commits: [],
        files: [],
        pendingReview: review,
        pullRequest,
        reactions: [],
        reviews: [],
        reviewThreads: [thread]
      },
      pullRequestId: 'pr_1',
      type: 'pull-request-snapshot'
    })
  })

  it('passes updates through when nothing is saving', () => {
    const event = {
      data: [{ ...pullRequest, body: 'From GitHub' }],
      type: 'pull-requests' as const
    }

    expect(keepPendingEdits(event, state)).toEqual(event)
  })
})

describe('closing a pull request while a sync arrives', () => {
  it('stays closed until the close settles, then follows the sync', async () => {
    const open = createPullRequest({ id: 'pr-1', state: 'OPEN' })
    const store = createStore({
      checks: { items: [] },
      comments: { items: [] },
      commits: { items: [] },
      modifiedFiles: { items: [] },
      pullRequests: { items: [open], listSynced: true },
      reactions: { items: [] },
      reviews: { items: [] },
      reviewThreads: { items: [] }
    })

    let resolveClose: (value: PullRequest) => void = () => undefined

    api.updatePullRequest.mockReturnValue(
      new Promise<PullRequest>((resolve) => {
        resolveClose = resolve
      })
    )

    const applySync = (data: PullRequest) =>
      store.dispatch(
        resourceEventToAction(
          keepPendingEdits(
            { data, pullRequestId: data.id, type: 'pull-request' },
            store.getState()
          )
        )
      )

    closePullRequest({ dispatch: store.dispatch, pullRequest: open })

    // A sync fetched before the click still says the pull request is open.
    applySync({ ...open, title: 'Renamed on GitHub' })

    expect(store.getState().pullRequests.items).toEqual([
      {
        ...open,
        closedAt: expect.any(String),
        state: 'CLOSED',
        title: 'Renamed on GitHub'
      }
    ])

    resolveClose({ ...open, state: 'CLOSED' })
    await flush()

    // Reopened on GitHub after the close: the sync wins again.
    applySync({ ...open, state: 'OPEN' })

    expect(store.getState().pullRequests.items).toEqual([
      { ...open, state: 'OPEN' }
    ])
  })
})
