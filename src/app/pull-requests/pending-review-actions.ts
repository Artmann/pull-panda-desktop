import { toast } from 'sonner'

import { deleteReview, submitReview } from '@/app/lib/api'
import { pendingFields } from '@/app/lib/mutations/pending-fields'
import { runOptimisticMutation } from '@/app/lib/mutations/run-optimistic-mutation'
import type { AppDispatch } from '@/app/store'
import {
  pendingReviewCommentsActions,
  type PendingReviewComment
} from '@/app/store/pending-review-comments-slice'
import {
  pendingReviewsActions,
  type PendingReview
} from '@/app/store/pending-reviews-slice'
import type { PullRequest } from '@/types/pull-request'

import { cancelReviewStart } from './start-pending-review'

// Submitting and cancelling a pending review, shared by the ReviewDrawer and
// the footer action bar. Both surfaces read the same draft body and pending
// comments out of the store, so either can finish a review.

export type ReviewEvent = 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT'

const eventLabels: Record<ReviewEvent, string> = {
  APPROVE: 'approved',
  COMMENT: 'submitted',
  REQUEST_CHANGES: 'requested changes on'
}

interface PendingReviewActionParameters {
  dispatch: AppDispatch
  // Pending comments live only in this app until the review is submitted, and
  // GitHub deletes a review's comments with it, so both actions clear them.
  pendingComments: PendingReviewComment[]
  pendingReview: PendingReview | undefined
  pullRequest: PullRequest
  reviewBody: string
  // The draft body lives in the drafts slice behind `useDraft`, so callers hand
  // us its setter rather than us reaching for the key ourselves.
  clearBody: () => void
  restoreBody: (body: string) => void
  onSettled?: () => void
}

interface SubmitPendingReviewParameters extends PendingReviewActionParameters {
  event: ReviewEvent
}

export function submitPendingReview({
  clearBody,
  dispatch,
  event,
  onSettled,
  pendingComments,
  pendingReview,
  pullRequest,
  restoreBody,
  reviewBody
}: SubmitPendingReviewParameters): void {
  if (!pendingReview) {
    onSettled?.()

    return
  }

  const reviewId = pendingReview.gitHubNumericId

  // A pending review is only submittable once the sync has given it a real
  // GitHub id; before that the optimistic record carries a placeholder.
  if (typeof reviewId !== 'number' || reviewId <= 0) {
    toast.error('Review not ready yet. Please wait for sync to complete.')
    onSettled?.()

    return
  }

  runPendingReviewMutation({
    clearBody,
    commit: () => {
      toast.success(`Successfully ${eventLabels[event]} the pull request`)
    },
    dispatch,
    errorMessage: 'Failed to submit review',
    onSettled,
    pendingComments,
    pendingReview,
    pullRequest,
    request: () =>
      submitReview({
        body: reviewBody || undefined,
        comments:
          pendingComments.length > 0
            ? pendingComments.map((comment) => ({
                body: comment.body,
                line: comment.line,
                path: comment.path,
                side: comment.side
              }))
            : undefined,
        event,
        owner: pullRequest.repositoryOwner,
        pullNumber: pullRequest.number,
        repo: pullRequest.repositoryName,
        reviewId
      }),
    restoreBody,
    reviewBody
  })
}

export function cancelPendingReview({
  clearBody,
  dispatch,
  onSettled,
  pendingComments,
  pendingReview,
  pullRequest,
  restoreBody,
  reviewBody
}: PendingReviewActionParameters): void {
  if (!pendingReview) {
    onSettled?.()

    return
  }

  const reviewId = pendingReview.gitHubNumericId

  // GitHub hasn't created the review yet. Clear it here, and have the start
  // delete it once GitHub does, so it doesn't come back.
  if (typeof reviewId !== 'number' || reviewId <= 0) {
    cancelReviewStart(pullRequest.id)
    clearPendingReview(dispatch, pullRequest.id)
    onSettled?.()

    return
  }

  runPendingReviewMutation({
    clearBody,
    dispatch,
    errorMessage: 'Failed to cancel review',
    onSettled,
    pendingComments,
    pendingReview,
    pullRequest,
    request: () =>
      deleteReview({
        owner: pullRequest.repositoryOwner,
        pullNumber: pullRequest.number,
        repo: pullRequest.repositoryName,
        reviewId
      }),
    restoreBody,
    reviewBody
  })
}

interface PendingReviewMutationParameters extends PendingReviewActionParameters {
  commit?: () => void
  errorMessage: string
  pendingReview: PendingReview
  request: () => Promise<unknown>
}

// Clears the review, its comments and the draft body straight away, and puts
// all three back if GitHub rejects the request.
function runPendingReviewMutation({
  clearBody,
  commit,
  dispatch,
  errorMessage,
  onSettled,
  pendingComments,
  pendingReview,
  pullRequest,
  request,
  restoreBody,
  reviewBody
}: PendingReviewMutationParameters): void {
  const previousReview = { ...pendingReview }
  const previousComments = [...pendingComments]

  runOptimisticMutation({
    commit,
    errorMessage,
    optimistic: () => {
      clearBody()
      clearPendingReview(dispatch, pullRequest.id)
    },
    pendingFields: [pendingFields.pendingReview(pullRequest.id)],
    request,
    rollback: () => {
      restoreBody(reviewBody)
      restorePendingReview(
        dispatch,
        pullRequest.id,
        previousReview,
        previousComments
      )
    },
    settled: onSettled
  })
}

function clearPendingReview(
  dispatch: AppDispatch,
  pullRequestId: string
): void {
  dispatch(pendingReviewsActions.clearReview({ pullRequestId }))
  dispatch(pendingReviewCommentsActions.clearComments({ pullRequestId }))
}

function restorePendingReview(
  dispatch: AppDispatch,
  pullRequestId: string,
  review: PendingReview,
  comments: PendingReviewComment[]
): void {
  dispatch(pendingReviewsActions.setReview({ pullRequestId, review }))

  for (const comment of comments) {
    dispatch(
      pendingReviewCommentsActions.addComment({ comment, pullRequestId })
    )
  }
}
