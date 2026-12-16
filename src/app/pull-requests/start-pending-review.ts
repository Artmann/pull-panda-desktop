import { createReview, deleteReview } from '@/app/lib/api'
import { pendingFields } from '@/app/lib/mutations/pending-fields'
import { runOptimisticMutation } from '@/app/lib/mutations/run-optimistic-mutation'
import type { AppDispatch } from '@/app/store'
import {
  draftsActions,
  getDraftKeyForInlineComment
} from '@/app/store/drafts-slice'
import {
  pendingReviewCommentsActions,
  type PendingReviewComment
} from '@/app/store/pending-review-comments-slice'
import {
  createOptimisticReview,
  pendingReviewsActions
} from '@/app/store/pending-reviews-slice'
import type { PullRequest } from '@/types/pull-request'

type CreatedReview = Awaited<ReturnType<typeof createReview>>

interface ReviewStart {
  // Set when the user cancels the review before GitHub has created it.
  cancelled: boolean
  // Inline comments added while the review was starting. They belong to a
  // review that may never exist, so a failed start takes them back out.
  comments: PendingReviewComment[]
}

// The review start in flight for each pull request, if any.
const reviewStarts = new Map<string, ReviewStart>()

interface StartPendingReviewParameters {
  dispatch: AppDispatch
  pullRequest: PullRequest
}

/**
 * Starts a pending review optimistically, shared by the footer button, the
 * "Start Review" command and the first inline comment. Returns synchronously;
 * a failure clears the review again, takes out the inline comments added
 * while it was starting (restoring them as drafts) and shows a toast.
 */
export function startPendingReview({
  dispatch,
  pullRequest
}: StartPendingReviewParameters): void {
  const pullRequestId = pullRequest.id
  const start: ReviewStart = { cancelled: false, comments: [] }

  reviewStarts.set(pullRequestId, start)

  runOptimisticMutation<CreatedReview | null>({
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
      }).then(
        (review): Promise<null> | CreatedReview =>
          start.cancelled
            ? deleteCancelledReview(pullRequest, review).then((): null => null)
            : review,
        (error: unknown): null => {
          // The user already cancelled; a review that never started needs
          // nothing more.
          if (start.cancelled) {
            return null
          }

          throw error
        }
      ),
    commit: (review) => {
      if (review) {
        dispatch(
          pendingReviewsActions.setReview({
            pullRequestId,
            review: { ...review, isCollapsed: false, pullRequestId }
          })
        )
      }
    },
    rollback: () => {
      // Cancelling already cleared the review and its comments.
      if (start.cancelled) {
        return
      }

      dispatch(pendingReviewsActions.clearReview({ pullRequestId }))
      restoreQueuedComments(dispatch, pullRequestId, start.comments)
    },
    settled: () => {
      if (reviewStarts.get(pullRequestId) === start) {
        reviewStarts.delete(pullRequestId)
      }
    },
    errorMessage: 'Failed to start review'
  })
}

// Records an inline comment added while the review is starting, so a failed
// start can take it back out. Does nothing when no start is in flight.
export function queueCommentForReviewStart(
  pullRequestId: string,
  comment: PendingReviewComment
): void {
  reviewStarts.get(pullRequestId)?.comments.push(comment)
}

// Called when the user cancels a review GitHub hasn't finished creating.
// Once GitHub creates it, it is deleted instead of shown.
export function cancelReviewStart(pullRequestId: string): void {
  const start = reviewStarts.get(pullRequestId)

  if (!start) {
    return
  }

  start.cancelled = true
  reviewStarts.delete(pullRequestId)
}

function deleteCancelledReview(
  pullRequest: PullRequest,
  review: CreatedReview
): Promise<void> {
  const reviewId = review.gitHubNumericId

  if (reviewId <= 0) {
    return Promise.resolve()
  }

  return deleteReview({
    owner: pullRequest.repositoryOwner,
    pullNumber: pullRequest.number,
    repo: pullRequest.repositoryName,
    reviewId
  }).catch(() => {
    throw new Error(
      'The review was cancelled, but GitHub still has it as pending. Cancel it again once it shows up.'
    )
  })
}

// Takes the comments back out and puts each one back in its draft, so
// nothing the user typed is lost.
function restoreQueuedComments(
  dispatch: AppDispatch,
  pullRequestId: string,
  comments: PendingReviewComment[]
): void {
  for (const comment of comments) {
    dispatch(
      pendingReviewCommentsActions.removeComment({
        commentId: comment.id,
        pullRequestId
      })
    )
    dispatch(
      draftsActions.setDraft({
        body: comment.body,
        key: getDraftKeyForInlineComment(
          pullRequestId,
          comment.path,
          comment.line,
          comment.side
        )
      })
    )
  }
}
