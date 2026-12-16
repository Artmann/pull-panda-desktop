import { createReview } from '@/app/lib/api'
import { pendingFields } from '@/app/lib/mutations/pending-fields'
import { runOptimisticMutation } from '@/app/lib/mutations/run-optimistic-mutation'
import type { AppDispatch } from '@/app/store'
import {
  createOptimisticReview,
  pendingReviewsActions
} from '@/app/store/pending-reviews-slice'
import type { PullRequest } from '@/types/pull-request'

interface StartPendingReviewParameters {
  dispatch: AppDispatch
  // Undo whatever the caller added on top of the review, like a first inline
  // comment, when GitHub refuses to start it.
  onFailure?: () => void
  pullRequest: PullRequest
}

/**
 * Starts a pending review optimistically, shared by the footer button, the
 * "Start Review" command and the first inline comment. Returns synchronously;
 * a failure clears the review again and shows a toast.
 */
export function startPendingReview({
  dispatch,
  onFailure,
  pullRequest
}: StartPendingReviewParameters): void {
  const pullRequestId = pullRequest.id

  runOptimisticMutation({
    optimistic: () =>
      dispatch(
        pendingReviewsActions.setReview({
          pullRequestId,
          review: createOptimisticReview(pullRequestId)
        })
      ),
    pendingFields: [pendingFields.pendingReview(pullRequestId)],
    request: () =>
      createReview({
        owner: pullRequest.repositoryOwner,
        pullNumber: pullRequest.number,
        repo: pullRequest.repositoryName
      }),
    commit: (review) =>
      dispatch(
        pendingReviewsActions.setReview({
          pullRequestId,
          review: { ...review, isCollapsed: false, pullRequestId }
        })
      ),
    rollback: () => {
      dispatch(pendingReviewsActions.clearReview({ pullRequestId }))
      onFailure?.()
    },
    errorMessage: 'Failed to start review'
  })
}
