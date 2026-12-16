import type { Comment as CommentRow } from '../database/schema'
import type { Comment } from '../types/pull-request-details'

// Maps a `comments` table row to the Comment shape the renderer works with,
// dropping database-only columns such as `deletedAt`.
export function commentFromRow(row: CommentRow): Comment {
  return {
    id: row.id,
    gitHubId: row.gitHubId,
    gitHubNumericId: row.gitHubNumericId,
    pullRequestId: row.pullRequestId,
    reviewId: row.reviewId,
    body: row.body,
    bodyHtml: row.bodyHtml,
    path: row.path,
    line: row.line,
    originalLine: row.originalLine,
    diffHunk: row.diffHunk,
    commitId: row.commitId,
    originalCommitId: row.originalCommitId,
    gitHubReviewId: row.gitHubReviewId,
    gitHubReviewThreadId: row.gitHubReviewThreadId,
    parentCommentGitHubId: row.parentCommentGitHubId,
    userLogin: row.userLogin,
    userAvatarUrl: row.userAvatarUrl,
    url: row.url,
    gitHubCreatedAt: row.gitHubCreatedAt,
    gitHubUpdatedAt: row.gitHubUpdatedAt,
    syncedAt: row.syncedAt
  }
}
