import type { PullRequest } from './pull-request'
import type {
  Check,
  Comment,
  CommentReaction,
  Commit,
  ModifiedFile,
  Review,
  ReviewThread
} from './pull-request-details'
import type { PendingReview } from '../main/bootstrap'
import type { SyncStatus } from './sync-status'

// Everything stored for one pull request, sent as one message after it syncs
// so the renderer applies it in a single store update.
export interface PullRequestSnapshot {
  checks: Check[]
  comments: Comment[]
  commits: Commit[]
  files: ModifiedFile[]
  // Left out when the signed-in user is unknown, so the pending review in the
  // store is left as it is.
  pendingReview?: PendingReview | null
  pullRequest: PullRequest | null
  reactions: CommentReaction[]
  reviews: Review[]
  reviewThreads: ReviewThread[]
}

export type ResourceUpdatedEvent =
  | { data: Check[]; pullRequestId: string; type: 'checks' }
  | { data: Comment[]; pullRequestId: string; type: 'comments' }
  | { data: Commit[]; pullRequestId: string; type: 'commits' }
  | { data: ModifiedFile[]; pullRequestId: string; type: 'modified-files' }
  | {
      data: PendingReview | null
      pullRequestId: string
      type: 'pending-review'
    }
  | { data: PullRequest; pullRequestId: string; type: 'pull-request' }
  | {
      data: PullRequestSnapshot
      pullRequestId: string
      type: 'pull-request-snapshot'
    }
  | { data: PullRequest[]; type: 'pull-requests' }
  | { data: CommentReaction[]; pullRequestId: string; type: 'reactions' }
  | { data: Review[]; pullRequestId: string; type: 'reviews' }
  | { data: ReviewThread[]; pullRequestId: string; type: 'review-threads' }
  | { data: SyncStatus; type: 'sync-status' }
