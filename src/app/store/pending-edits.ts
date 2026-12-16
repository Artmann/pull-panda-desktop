import {
  keepPendingFields,
  pendingEntities,
  pendingFieldsOf
} from '@/app/lib/mutations/pending-fields'
import type { PendingReview } from '@/main/bootstrap'
import type {
  PullRequestSnapshot,
  ResourceUpdatedEvent
} from '@/types/ipc-events'
import type { PullRequest } from '@/types/pull-request'
import type { Comment, ReviewThread } from '@/types/pull-request-details'

import type { RootState } from '.'

// Keys for `runSerialMutation`: mutations that share one are sent one at a
// time, because each overwrites the same resource on GitHub.
export const pendingEditKeys = {
  commentBody: (commentId: string) => `comment-body:${commentId}`,
  pullRequestBody: (pullRequestId: string) =>
    `pull-request-body:${pullRequestId}`,
  pullRequestTitle: (pullRequestId: string) =>
    `pull-request-title:${pullRequestId}`
}

/**
 * Keeps values the user is still saving out of an update pushed from the main
 * process. The database only has what GitHub has confirmed, so a sync that
 * broadcasts mid-save would show the old value for a moment and then flick
 * back once the save lands. Every field a running mutation registered keeps
 * its local value until the mutation settles.
 */
export function keepPendingEdits(
  event: ResourceUpdatedEvent,
  state: RootState
): ResourceUpdatedEvent {
  switch (event.type) {
    case 'comments':
      return { ...event, data: keepPendingComments(event.data, state) }

    case 'pending-review':
      return {
        ...event,
        data: keepPendingReview(event.pullRequestId, event.data, state)
      }

    case 'pull-request':
      return {
        ...event,
        data: keepPendingPullRequest(event.data, state)
      }

    case 'pull-request-snapshot':
      return {
        ...event,
        data: keepPendingSnapshot(event.pullRequestId, event.data, state)
      }

    case 'pull-requests':
      return {
        ...event,
        data: event.data.map((pullRequest) =>
          keepPendingPullRequest(pullRequest, state)
        )
      }

    case 'review-threads':
      return { ...event, data: keepPendingThreads(event.data, state) }

    default:
      return event
  }
}

function keepPendingComments(comments: Comment[], state: RootState): Comment[] {
  return comments.map((comment) =>
    keepPendingRecord(pendingEntities.comment(comment.id), comment, () =>
      state.comments.items.find((item) => item.id === comment.id)
    )
  )
}

// A pending review with a field still saving keeps the local copy whole.
function keepPendingReview(
  pullRequestId: string,
  review: PendingReview | null,
  state: RootState
): PendingReview | null {
  if (
    pendingFieldsOf(pendingEntities.pendingReview(pullRequestId)).length === 0
  ) {
    return review
  }

  return state.pendingReviews[pullRequestId] ?? null
}

function keepPendingSnapshot(
  pullRequestId: string,
  snapshot: PullRequestSnapshot,
  state: RootState
): PullRequestSnapshot {
  return {
    ...snapshot,
    comments: keepPendingComments(snapshot.comments, state),
    ...(snapshot.pendingReview === undefined
      ? {}
      : {
          pendingReview: keepPendingReview(
            pullRequestId,
            snapshot.pendingReview,
            state
          )
        }),
    pullRequest:
      snapshot.pullRequest &&
      keepPendingPullRequest(snapshot.pullRequest, state),
    reviewThreads: keepPendingThreads(snapshot.reviewThreads, state)
  }
}

function keepPendingThreads(
  threads: ReviewThread[],
  state: RootState
): ReviewThread[] {
  return threads.map((thread) =>
    keepPendingRecord(
      pendingEntities.reviewThread(thread.gitHubId),
      thread,
      () =>
        state.reviewThreads.items.find(
          (item) => item.gitHubId === thread.gitHubId
        )
    )
  )
}

function keepPendingPullRequest(
  pullRequest: PullRequest,
  state: RootState
): PullRequest {
  return keepPendingRecord(
    pendingEntities.pullRequest(pullRequest.id),
    pullRequest,
    () => state.pullRequests.items.find((item) => item.id === pullRequest.id)
  )
}

// Looks up the local record only when one of its fields is saving, since most
// events touch nothing that is.
function keepPendingRecord<Record extends object>(
  entity: string,
  incoming: Record,
  findLocal: () => Record | undefined
): Record {
  if (pendingFieldsOf(entity).length === 0) {
    return incoming
  }

  return keepPendingFields(entity, incoming, findLocal())
}
