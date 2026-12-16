import { eq, sql } from 'drizzle-orm'
import { Effect, Either } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  type InMemoryDatabase,
  makeInMemoryDatabase
} from '../../database/__test-helpers__/in-memory-database'
import { commits, pullRequests, type NewCommit } from '../../database/schema'
import { createPullRequestFixture } from '../../main/api/operations/__test-helpers__/fixtures'
import { deletePullRequestData } from '../operations/delete-pull-request'
import { reconcileBySoftDelete } from '../shared/reconcile'
import { Database, DatabaseLive } from './database'

const mocks = vi.hoisted(() => ({
  database: { current: null as unknown }
}))

vi.mock('../../database', () => ({
  getDatabase: () => mocks.database.current,
  isDatabaseInitialized: () => true
}))

const pullRequestId = 'pr_1'

const commitRow = (sha: string): NewCommit => ({
  authorAvatarUrl: null,
  authorLogin: null,
  deletedAt: null,
  gitHubCreatedAt: null,
  gitHubId: sha,
  hash: sha,
  id: `commit-${sha}`,
  linesAdded: null,
  linesRemoved: null,
  message: `message for ${sha}`,
  pullRequestId,
  syncedAt: '2026-01-01T00:00:00Z',
  url: null
})

function storedCommits(database: InMemoryDatabase) {
  return database
    .select({ deletedAt: commits.deletedAt, gitHubId: commits.gitHubId })
    .from(commits)
    .orderBy(commits.gitHubId)
    .all()
}

function runLive<A, E>(effect: Effect.Effect<A, E, Database>) {
  return Effect.runPromise(
    Effect.either(Effect.provide(effect, DatabaseLive))
  )
}

describe('DatabaseLive transactions', () => {
  let database: InMemoryDatabase

  beforeEach(async () => {
    database = await makeInMemoryDatabase()
    mocks.database.current = database

    database
      .insert(pullRequests)
      .values(createPullRequestFixture({ id: pullRequestId }))
      .run()
    database.insert(commits).values(commitRow('sha-a')).run()
  })

  it('keeps every row when deleting a pull request fails part way', async () => {
    // The child rows are deleted first, then this aborts the final delete.
    database.run(
      sql.raw(`CREATE TRIGGER fail_pull_request_delete
        BEFORE DELETE ON pull_requests
        BEGIN SELECT RAISE(ABORT, 'injected failure'); END`)
    )

    const result = await runLive(deletePullRequestData(pullRequestId))

    expect(Either.isLeft(result)).toEqual(true)
    expect(storedCommits(database)).toEqual([
      { deletedAt: null, gitHubId: 'sha-a' }
    ])
    expect(
      database
        .select({ id: pullRequests.id })
        .from(pullRequests)
        .where(eq(pullRequests.id, pullRequestId))
        .all()
    ).toEqual([{ id: pullRequestId }])
  })

  it('rolls back a reconcile whose soft-delete fails after its upserts', async () => {
    database.run(
      sql.raw(`CREATE TRIGGER fail_commit_soft_delete
        BEFORE UPDATE OF deleted_at ON commits
        WHEN NEW.deleted_at IS NOT NULL
        BEGIN SELECT RAISE(ABORT, 'injected failure'); END`)
    )

    const now = '2026-02-01T00:00:00Z'

    const result = await runLive(
      Effect.gen(function* () {
        const live = yield* Database

        return yield* live.use('test.reconcileCommits', (db) =>
          reconcileBySoftDelete(db, commits, {
            build: (sha, existingId) => ({
              ...commitRow(sha),
              id: existingId ?? `commit-${sha}`
            }),
            items: ['sha-b'],
            keyOfItem: (sha) => sha,
            keyOfRow: (row) => row.gitHubId,
            now,
            scope: [eq(commits.pullRequestId, pullRequestId)]
          })
        )
      })
    )

    expect(Either.isLeft(result)).toEqual(true)
    expect(storedCommits(database)).toEqual([
      { deletedAt: null, gitHubId: 'sha-a' }
    ])
  })
})
