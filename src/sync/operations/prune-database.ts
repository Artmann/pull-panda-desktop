import { and, inArray, isNotNull, lt } from 'drizzle-orm'
import { Effect } from 'effect'

import {
  checks,
  commentReactions,
  comments,
  commits,
  etags,
  modifiedFiles,
  pullRequests,
  reviewThreads,
  reviews
} from '../../database/schema'
import { Database } from '../services/database'

const dayMs = 24 * 60 * 60 * 1000

// Soft-deleted rows are kept a while so a row that briefly disappears from
// GitHub's response (a flaky page, a re-run check) is revived rather than
// re-inserted. After this they are gone for good.
const softDeletedRetentionMs = 7 * dayMs

// Pull requests that no longer show up in the user's lists are kept this long
// after their last update or view.
const pullRequestRetentionMs = 30 * dayMs

const deleteBatchSize = 500

const softDeletedTables = [
  checks,
  commentReactions,
  comments,
  commits,
  modifiedFiles,
  reviewThreads,
  reviews
] as const

export interface PruneDatabaseInput {
  // Pull requests open in the UI right now; never pruned.
  activePullRequestIds: ReadonlySet<string>
  now: number
}

interface PruneDatabaseResult {
  deletedPullRequestIds: string[]
  softDeletedRowsRemoved: number
}

interface RetentionCandidate {
  id: string
  isAssignee: boolean
  isAuthor: boolean
  isReviewer: boolean
  lastViewedAt: string | null
  state: string
  updatedAt: string
}

// A pull request is pruned when it has left every list the user sees
// (merged, closed, or open but the user is no longer its author, assignee or
// requested reviewer), nothing happened on it and the user hasn't looked at it
// for the retention period, and it isn't open in the UI.
//
// `hiddenAt` is deliberately ignored. Hiding is stored on the pull request row
// and only matters while the pull request would otherwise show in the main
// list; a finished or unrelated pull request that is pruned can't come back
// through the user's open-PR searches unless the user becomes involved again,
// and then it should show up.
function shouldPrunePullRequest(
  pullRequest: RetentionCandidate,
  input: PruneDatabaseInput
): boolean {
  if (input.activePullRequestIds.has(pullRequest.id)) {
    return false
  }

  const isInvolved =
    pullRequest.isAuthor || pullRequest.isAssignee || pullRequest.isReviewer

  if (pullRequest.state === 'OPEN' && isInvolved) {
    return false
  }

  const cutoff = input.now - pullRequestRetentionMs
  const lastTouchedAt = Math.max(
    Date.parse(pullRequest.updatedAt),
    pullRequest.lastViewedAt === null ? 0 : Date.parse(pullRequest.lastViewedAt)
  )

  return lastTouchedAt < cutoff
}

function chunk<Item>(items: Item[], size: number): Item[][] {
  const chunks: Item[][] = []

  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size))
  }

  return chunks
}

// Keeps the database from growing forever: removes soft-deleted child rows
// past their retention and pull requests the user no longer sees, with all
// their data. Runs in one transaction.
export const pruneDatabase = (input: PruneDatabaseInput) =>
  Effect.gen(function* () {
    const database = yield* Database
    const softDeletedCutoff = new Date(
      input.now - softDeletedRetentionMs
    ).toISOString()

    const result = yield* database.use(
      'pruneDatabase',
      (db): PruneDatabaseResult => {
        let softDeletedRowsRemoved = 0

        for (const table of softDeletedTables) {
          softDeletedRowsRemoved += db
            .delete(table)
            .where(
              and(
                isNotNull(table.deletedAt),
                lt(table.deletedAt, softDeletedCutoff)
              )
            )
            .returning({ id: table.id })
            .all().length
        }

        const deletedPullRequestIds = db
          .select({
            id: pullRequests.id,
            isAssignee: pullRequests.isAssignee,
            isAuthor: pullRequests.isAuthor,
            isReviewer: pullRequests.isReviewer,
            lastViewedAt: pullRequests.lastViewedAt,
            state: pullRequests.state,
            updatedAt: pullRequests.updatedAt
          })
          .from(pullRequests)
          .all()
          .filter((pullRequest) => shouldPrunePullRequest(pullRequest, input))
          .map((pullRequest) => pullRequest.id)

        for (const ids of chunk(deletedPullRequestIds, deleteBatchSize)) {
          for (const table of softDeletedTables) {
            db.delete(table).where(inArray(table.pullRequestId, ids)).run()
          }

          db.delete(etags).where(inArray(etags.resourceId, ids)).run()
          db.delete(pullRequests).where(inArray(pullRequests.id, ids)).run()
        }

        return { deletedPullRequestIds, softDeletedRowsRemoved }
      }
    )

    yield* Effect.logInfo(
      `Pruned ${result.deletedPullRequestIds.length} pull requests and ${result.softDeletedRowsRemoved} soft-deleted rows`
    )

    return result
  }).pipe(Effect.withSpan('sync.pruneDatabase'))
