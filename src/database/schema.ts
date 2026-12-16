import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex
} from 'drizzle-orm/sqlite-core'

export const pullRequests = sqliteTable(
  'pull_requests',
  {
    id: text('id').primaryKey(),

    number: integer('number').notNull(),
    title: text('title').notNull(),
    state: text('state').notNull(),
    url: text('url').notNull(),

    repositoryOwner: text('repository_owner').notNull(),
    repositoryName: text('repository_name').notNull(),

    authorLogin: text('author_login'),
    authorAvatarUrl: text('author_avatar_url'),

    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    closedAt: text('closed_at'),
    mergedAt: text('merged_at'),

    body: text('body'),
    bodyHtml: text('body_html'),
    headRefName: text('head_ref_name'),
    baseRefName: text('base_ref_name'),

    isDraft: integer('is_draft', { mode: 'boolean' }).notNull().default(false),
    isAuthor: integer('is_author', { mode: 'boolean' })
      .notNull()
      .default(false),
    isAssignee: integer('is_assignee', { mode: 'boolean' })
      .notNull()
      .default(false),
    isReviewer: integer('is_reviewer', { mode: 'boolean' })
      .notNull()
      .default(false),

    labels: text('labels'),
    assignees: text('assignees'),
    requestedReviewers: text('requested_reviewers'),

    syncedAt: text('synced_at').notNull(),
    detailsSyncedAt: text('details_synced_at'),

    // A short summary of the PR's state (head commit, check counts, review
    // decision) read by the cheap list probe. `detailsFingerprint` is the value
    // it had when details were last synced; when they differ, details are due.
    fingerprint: text('fingerprint'),
    detailsFingerprint: text('details_fingerprint'),

    // GitHub's `updatedAt` for the PR, read when the last details sync started.
    // Comparing it with the current `updatedAt` catches changes made while that
    // sync ran, without comparing GitHub's clock to ours.
    detailsUpdatedAt: text('details_updated_at'),

    // GitHub's verdict on whether the branch's review rules are met (APPROVED,
    // CHANGES_REQUESTED or REVIEW_REQUIRED), or null when no rule applies.
    reviewDecision: text('review_decision'),

    // Local-only. Never written by the syncer, so they must stay out of the
    // `onConflictDoUpdate` set in sync/operations/sync-pull-requests.ts.
    // `hiddenAt` is set when the reader hides the pull request from the
    // sidebar's default list.
    hiddenAt: text('hidden_at'),
    lastViewedAt: text('last_viewed_at')
  },
  // The details sync and the stale sweep only read open pull requests.
  (table) => [index('pull_requests_state_idx').on(table.state)]
)

export type PullRequest = typeof pullRequests.$inferSelect
export type NewPullRequest = typeof pullRequests.$inferInsert

export const reviews = sqliteTable(
  'reviews',
  {
    id: text('id').primaryKey(),
    gitHubId: text('github_id').notNull(),
    gitHubNumericId: integer('github_numeric_id'),
    pullRequestId: text('pull_request_id').notNull(),

    state: text('state').notNull(),
    body: text('body'),
    bodyHtml: text('body_html'),
    url: text('url'),

    authorLogin: text('author_login'),
    authorAvatarUrl: text('author_avatar_url'),

    gitHubCreatedAt: text('github_created_at'),
    gitHubSubmittedAt: text('github_submitted_at'),

    syncedAt: text('synced_at').notNull(),
    deletedAt: text('deleted_at')
  },
  (table) => [index('reviews_pull_request_id_idx').on(table.pullRequestId)]
)

export type Review = typeof reviews.$inferSelect
export type NewReview = typeof reviews.$inferInsert

export const comments = sqliteTable(
  'comments',
  {
    id: text('id').primaryKey(),
    gitHubId: text('github_id').notNull(),
    gitHubNumericId: integer('github_numeric_id'),
    pullRequestId: text('pull_request_id').notNull(),
    reviewId: text('review_id'),

    body: text('body'),
    bodyHtml: text('body_html'),
    path: text('path'),
    line: integer('line'),
    originalLine: integer('original_line'),
    diffHunk: text('diff_hunk'),
    commitId: text('commit_id'),
    originalCommitId: text('original_commit_id'),

    gitHubReviewId: text('github_review_id'),
    gitHubReviewThreadId: text('github_review_thread_id'),
    parentCommentGitHubId: text('parent_comment_github_id'),

    userLogin: text('user_login'),
    userAvatarUrl: text('user_avatar_url'),

    url: text('url'),
    gitHubCreatedAt: text('github_created_at'),
    gitHubUpdatedAt: text('github_updated_at'),

    syncedAt: text('synced_at').notNull(),
    deletedAt: text('deleted_at')
  },
  (table) => [
    index('comments_github_id_idx').on(table.gitHubId),
    index('comments_pull_request_id_idx').on(table.pullRequestId)
  ]
)

export type Comment = typeof comments.$inferSelect
export type NewComment = typeof comments.$inferInsert

export const commentReactions = sqliteTable(
  'comment_reactions',
  {
    id: text('id').primaryKey(),
    gitHubId: text('github_id').notNull(),
    commentId: text('comment_id').notNull(),
    pullRequestId: text('pull_request_id').notNull(),

    content: text('content').notNull(),
    userLogin: text('user_login'),
    userId: text('user_id'),

    syncedAt: text('synced_at').notNull(),
    deletedAt: text('deleted_at')
  },
  (table) => [
    index('comment_reactions_comment_id_idx').on(table.commentId),
    index('comment_reactions_pull_request_id_idx').on(table.pullRequestId)
  ]
)

export type CommentReaction = typeof commentReactions.$inferSelect
export type NewCommentReaction = typeof commentReactions.$inferInsert

export const reviewThreads = sqliteTable(
  'review_threads',
  {
    id: text('id').primaryKey(),
    gitHubId: text('github_id').notNull(),
    pullRequestId: text('pull_request_id').notNull(),

    isResolved: integer('is_resolved', { mode: 'boolean' })
      .notNull()
      .default(false),
    resolvedByLogin: text('resolved_by_login'),

    syncedAt: text('synced_at').notNull(),
    deletedAt: text('deleted_at')
  },
  (table) => [
    index('review_threads_pull_request_id_idx').on(table.pullRequestId),
    index('review_threads_github_id_idx').on(table.gitHubId)
  ]
)

export type ReviewThread = typeof reviewThreads.$inferSelect
export type NewReviewThread = typeof reviewThreads.$inferInsert

export const checks = sqliteTable(
  'checks',
  {
    id: text('id').primaryKey(),
    gitHubId: text('github_id').notNull(),
    pullRequestId: text('pull_request_id').notNull(),

    name: text('name').notNull(),
    state: text('state'),
    conclusion: text('conclusion'),
    commitSha: text('commit_sha'),
    checkSuiteId: integer('check_suite_id'),
    suiteName: text('suite_name'),
    durationInSeconds: integer('duration_in_seconds'),

    detailsUrl: text('details_url'),
    message: text('message'),
    url: text('url'),

    gitHubCreatedAt: text('github_created_at'),
    gitHubUpdatedAt: text('github_updated_at'),

    syncedAt: text('synced_at').notNull(),
    deletedAt: text('deleted_at')
  },
  (table) => [
    index('checks_pull_request_id_idx').on(table.pullRequestId),
    uniqueIndex('checks_pull_request_id_github_id_idx').on(
      table.pullRequestId,
      table.gitHubId
    )
  ]
)

export type Check = typeof checks.$inferSelect
export type NewCheck = typeof checks.$inferInsert

export const commits = sqliteTable(
  'commits',
  {
    id: text('id').primaryKey(),
    gitHubId: text('github_id').notNull(),
    pullRequestId: text('pull_request_id').notNull(),

    hash: text('hash').notNull(),
    message: text('message'),
    url: text('url'),

    authorLogin: text('author_login'),
    authorAvatarUrl: text('author_avatar_url'),

    linesAdded: integer('lines_added'),
    linesRemoved: integer('lines_removed'),

    gitHubCreatedAt: text('github_created_at'),

    syncedAt: text('synced_at').notNull(),
    deletedAt: text('deleted_at')
  },
  (table) => [index('commits_pull_request_id_idx').on(table.pullRequestId)]
)

export type Commit = typeof commits.$inferSelect
export type NewCommit = typeof commits.$inferInsert

export const modifiedFiles = sqliteTable(
  'modified_files',
  {
    id: text('id').primaryKey(),
    pullRequestId: text('pull_request_id').notNull(),

    filename: text('filename').notNull(),
    filePath: text('file_path').notNull(),
    previousFilename: text('previous_filename'),
    status: text('status'),

    additions: integer('additions'),
    deletions: integer('deletions'),
    changes: integer('changes'),

    diffHunk: text('diff_hunk'),
    blobSha: text('blob_sha'),

    syncedAt: text('synced_at').notNull(),
    deletedAt: text('deleted_at')
  },
  (table) => [
    index('modified_files_pull_request_id_idx').on(table.pullRequestId)
  ]
)

export type ModifiedFile = typeof modifiedFiles.$inferSelect
export type NewModifiedFile = typeof modifiedFiles.$inferInsert

export const etags = sqliteTable(
  'etags',
  {
    id: text('id').primaryKey(),
    endpointType: text('endpoint_type').notNull(),
    resourceId: text('resource_id').notNull(),
    etag: text('etag').notNull(),
    lastModified: text('last_modified'),
    validatedAt: text('validated_at').notNull()
  },
  (table) => [
    index('etags_endpoint_resource_idx').on(
      table.endpointType,
      table.resourceId
    )
  ]
)

export type ETag = typeof etags.$inferSelect
export type NewETag = typeof etags.$inferInsert

export const inaccessibleRepositories = sqliteTable(
  'inaccessible_repositories',
  {
    id: text('id').primaryKey(), // "owner/name"
    owner: text('owner').notNull(),
    name: text('name').notNull(),
    detectedAt: text('detected_at').notNull()
  }
)

export type InaccessibleRepository =
  typeof inaccessibleRepositories.$inferSelect

// When each kind of sync last finished, so the app can tell an account that
// has never synced (show a loading state) from one with nothing open.
export const syncState = sqliteTable('sync_state', {
  key: text('key').primaryKey(),
  completedAt: text('completed_at').notNull()
})
