import {
  keepPendingFields,
  pendingEntities,
  pendingFieldsOf
} from '@/app/lib/mutations/pending-fields'
import type { ResourceUpdatedEvent } from '@/types/ipc-events'
import type { PullRequest } from '@/types/pull-request'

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
      return {
        ...event,
        data: event.data.map((comment) =>
          keepPendingRecord(pendingEntities.comment(comment.id), comment, () =>
            state.comments.items.find((item) => item.id === comment.id)
          )
        )
      }

    case 'pending-review':
      if (
        pendingFieldsOf(pendingEntities.pendingReview(event.pullRequestId))
          .length === 0
      ) {
        return event
      }

      return {
        ...event,
        data: state.pendingReviews[event.pullRequestId] ?? null
      }

    case 'pull-request':
      return {
        ...event,
        data: keepPendingPullRequest(event.data, state)
      }

    case 'pull-requests':
      return {
        ...event,
        data: event.data.map((pullRequest) =>
          keepPendingPullRequest(pullRequest, state)
        )
      }

    case 'review-threads':
      return {
        ...event,
        data: event.data.map((thread) =>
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

    default:
      return event
  }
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
