import { Effect } from 'effect'

import type {
  Comment,
  NewComment,
  NewPullRequest,
  NewReviewThread,
  ReviewThread
} from '../../database/schema'

// Edits the user makes in the app go to GitHub and then straight into the
// database. A sync that fetched the same record before the edit landed would
// otherwise write the old value back over it, and the renderer would show the
// edit flick back until the next sync. Edits register each field they change
// here while they run, so the sync can tell when what it fetched is older than
// what is stored.

interface LocalWrite {
  // Edits of this record still waiting on GitHub.
  active: number
  // When the most recent edit of this record finished, in milliseconds.
  finishedAt: number
}

const writes = new Map<string, LocalWrite>()

// The pull request fields the app changes, each with the columns it covers.
const pullRequestColumns = {
  body: ['body', 'bodyHtml'],
  isDraft: ['isDraft'],
  requestedReviewers: ['requestedReviewers'],
  // Merging, closing and reopening all change when the state last changed.
  state: ['closedAt', 'mergedAt', 'state'],
  title: ['title']
} as const satisfies Record<string, ReadonlyArray<keyof NewPullRequest>>

export type PullRequestWriteField = keyof typeof pullRequestColumns

export const localWriteKeys = {
  comment: (gitHubId: string) => `comment:${gitHubId}`,
  pullRequest: (pullRequestId: string, field: PullRequestWriteField) =>
    `pull-request:${pullRequestId}:${field}`,
  reviewThreadResolution: (gitHubId: string) =>
    `review-thread:${gitHubId}:resolution`
}

/**
 * Whether a local edit of the record was running at any point after `since`,
 * a timestamp taken before the sync sent its request. When it was, the
 * response may predate the edit and must not replace the stored text.
 */
export function hasLocalWriteSince(key: string, since: number): boolean {
  const write = writes.get(key)

  if (!write) {
    return false
  }

  return write.active > 0 || write.finishedAt >= since
}

/**
 * The comment row a sync is about to store, with the stored body kept when
 * the user edited the comment in the app after `fetchedAt`.
 */
export function keepLocallyEditedBody(
  row: NewComment,
  existing: Comment | undefined,
  fetchedAt: number
): NewComment {
  if (
    !existing ||
    !hasLocalWriteSince(localWriteKeys.comment(row.gitHubId), fetchedAt)
  ) {
    return row
  }

  return { ...row, body: existing.body, bodyHtml: existing.bodyHtml }
}

/**
 * The pull request columns a sync is about to store, without those the user
 * changed in the app after `fetchedAt`, so the stored values stay.
 */
export function withoutLocallyWrittenColumns<
  Columns extends Partial<NewPullRequest>
>(columns: Columns, pullRequestId: string, fetchedAt: number): Columns {
  const result = { ...columns }

  for (const field of Object.keys(
    pullRequestColumns
  ) as Array<PullRequestWriteField>) {
    if (
      !hasLocalWriteSince(
        localWriteKeys.pullRequest(pullRequestId, field),
        fetchedAt
      )
    ) {
      continue
    }

    for (const column of pullRequestColumns[field]) {
      delete result[column]
    }
  }

  return result
}

/**
 * The review thread row a sync is about to store, with the stored resolution
 * kept when the user resolved or unresolved the thread after `fetchedAt`.
 */
export function keepLocallyWrittenResolution(
  row: NewReviewThread,
  existing: ReviewThread | undefined,
  fetchedAt: number
): NewReviewThread {
  if (
    !existing ||
    !hasLocalWriteSince(
      localWriteKeys.reviewThreadResolution(row.gitHubId),
      fetchedAt
    )
  ) {
    return row
  }

  return {
    ...row,
    isResolved: existing.isResolved,
    resolvedByLogin: existing.resolvedByLogin
  }
}

/** Runs `effect` as a local edit of the records or fields under `keys`. */
export const trackLocalWrite = <A, E, R>(
  keys: ReadonlyArray<string>,
  effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      keys.map((key) => {
        const write = writes.get(key) ?? { active: 0, finishedAt: 0 }

        write.active += 1
        writes.set(key, write)

        return write
      })
    ),
    () => effect,
    (started) =>
      Effect.sync(() => {
        const now = Date.now()

        for (const write of started) {
          write.active -= 1
          write.finishedAt = now
        }
      })
  )
