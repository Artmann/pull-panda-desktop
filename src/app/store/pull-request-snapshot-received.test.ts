import { describe, expect, it } from 'vitest'

import {
  createCheck,
  createCommentFixture,
  createPullRequest,
  createReviewFixture,
  createThread
} from '@/app/pull-requests/tasks/__test-helpers__/factories'
import type { PendingReview } from '@/main/bootstrap'
import type { PullRequestSnapshot } from '@/types/ipc-events'

import { createStore } from '.'
import { pullRequestSnapshotReceived } from './pull-request-snapshot-received'

function createSnapshot(syncedAt: string): PullRequestSnapshot {
  return {
    checks: [createCheck({ id: 'check-1', pullRequestId: 'pr-1', syncedAt })],
    comments: [
      createCommentFixture({ id: 'comment-1', pullRequestId: 'pr-1', syncedAt })
    ],
    commits: [],
    files: [],
    pendingReview: null,
    pullRequest: createPullRequest({ id: 'pr-1', syncedAt }),
    reactions: [],
    reviews: [
      createReviewFixture({ id: 'review-1', pullRequestId: 'pr-1', syncedAt })
    ],
    reviewThreads: [createThread({ id: 'thread-1', pullRequestId: 'pr-1' })]
  }
}

describe('pullRequestSnapshotReceived', () => {
  it('applies a whole pull request sync in one store update', () => {
    const store = createStore()
    const snapshot = createSnapshot('2026-01-01T00:00:00Z')
    let updates = 0

    store.subscribe(() => {
      updates += 1
    })

    store.dispatch(
      pullRequestSnapshotReceived({ pullRequestId: 'pr-1', snapshot })
    )

    const state = store.getState()

    expect(updates).toEqual(1)
    expect({
      checks: state.checks.items,
      comments: state.comments.items,
      pullRequests: state.pullRequests.items,
      reviews: state.reviews.items,
      reviewThreads: state.reviewThreads.items
    }).toEqual({
      checks: snapshot.checks,
      comments: snapshot.comments,
      pullRequests: [snapshot.pullRequest],
      reviews: snapshot.reviews,
      reviewThreads: snapshot.reviewThreads
    })
  })

  it('keeps the whole state when the next sync delivers the same data', () => {
    const store = createStore()

    store.dispatch(
      pullRequestSnapshotReceived({
        pullRequestId: 'pr-1',
        snapshot: createSnapshot('2026-01-01T00:00:00Z')
      })
    )

    const before = store.getState()

    store.dispatch(
      pullRequestSnapshotReceived({
        pullRequestId: 'pr-1',
        snapshot: createSnapshot('2026-01-02T00:00:00Z')
      })
    )

    expect(store.getState()).toBe(before)
  })

  it('leaves the pending review alone when the snapshot has none to report', () => {
    const store = createStore()
    const review: PendingReview = {
      authorAvatarUrl: null,
      authorLogin: 'octocat',
      body: null,
      gitHubId: 'PRR_1',
      gitHubNumericId: 1,
      id: 'review-1',
      isCollapsed: true,
      pullRequestId: 'pr-1',
      state: 'PENDING'
    }

    store.dispatch(
      pullRequestSnapshotReceived({
        pullRequestId: 'pr-1',
        snapshot: {
          ...createSnapshot('2026-01-01T00:00:00Z'),
          pendingReview: review
        }
      })
    )

    const { pendingReview: _omitted, ...withoutReview } = createSnapshot(
      '2026-01-02T00:00:00Z'
    )

    store.dispatch(
      pullRequestSnapshotReceived({
        pullRequestId: 'pr-1',
        snapshot: withoutReview
      })
    )

    expect(store.getState().pendingReviews).toEqual({ 'pr-1': review })

    store.dispatch(
      pullRequestSnapshotReceived({
        pullRequestId: 'pr-1',
        snapshot: createSnapshot('2026-01-03T00:00:00Z')
      })
    )

    expect(store.getState().pendingReviews).toEqual({})
  })
})
