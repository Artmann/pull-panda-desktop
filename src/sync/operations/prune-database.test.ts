import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  type InMemoryDatabase,
  makeInMemoryDatabase
} from '../../database/__test-helpers__/in-memory-database'
import {
  commits,
  etags,
  pullRequests,
  type NewCommit
} from '../../database/schema'
import { createPullRequestFixture } from '../../main/api/operations/__test-helpers__/fixtures'
import { DatabaseLive } from '../services/database'
import { pruneDatabase } from './prune-database'

const mocks = vi.hoisted(() => ({
  database: { current: null as unknown }
}))

vi.mock('../../database', () => ({
  getDatabase: () => mocks.database.current,
  isDatabaseInitialized: () => true
}))

const now = Date.parse('2026-06-01T00:00:00Z')
const longAgo = '2026-03-01T00:00:00Z'
const recently = '2026-05-25T00:00:00Z'

const commitRow = (
  id: string,
  pullRequestId: string,
  deletedAt: string | null
): NewCommit => ({
  authorAvatarUrl: null,
  authorLogin: null,
  deletedAt,
  gitHubCreatedAt: null,
  gitHubId: id,
  hash: id,
  id,
  linesAdded: null,
  linesRemoved: null,
  message: 'message',
  pullRequestId,
  syncedAt: longAgo,
  url: null
})

function insertPullRequest(
  database: InMemoryDatabase,
  overrides: Parameters<typeof createPullRequestFixture>[0]
) {
  database
    .insert(pullRequests)
    .values(createPullRequestFixture(overrides))
    .run()
}

function remaining(database: InMemoryDatabase) {
  return {
    commits: database
      .select({ id: commits.id })
      .from(commits)
      .orderBy(commits.id)
      .all()
      .map((row) => row.id),
    etags: database
      .select({ id: etags.id })
      .from(etags)
      .all()
      .map((row) => row.id),
    pullRequests: database
      .select({ id: pullRequests.id })
      .from(pullRequests)
      .orderBy(pullRequests.id)
      .all()
      .map((row) => row.id)
  }
}

describe('pruneDatabase', () => {
  let database: InMemoryDatabase

  beforeEach(async () => {
    database = await makeInMemoryDatabase()
    mocks.database.current = database
  })

  it('removes pull requests the user no longer sees and old soft-deleted rows', async () => {
    insertPullRequest(database, {
      id: 'merged_old',
      state: 'MERGED',
      updatedAt: longAgo
    })
    insertPullRequest(database, {
      hiddenAt: longAgo,
      id: 'closed_old_hidden',
      state: 'CLOSED',
      updatedAt: longAgo
    })
    insertPullRequest(database, {
      id: 'merged_recent',
      state: 'MERGED',
      updatedAt: recently
    })
    insertPullRequest(database, {
      id: 'merged_viewed_recently',
      lastViewedAt: recently,
      state: 'MERGED',
      updatedAt: longAgo
    })
    insertPullRequest(database, {
      id: 'merged_open_in_ui',
      state: 'MERGED',
      updatedAt: longAgo
    })
    insertPullRequest(database, {
      id: 'open_involved',
      isAuthor: true,
      state: 'OPEN',
      updatedAt: longAgo
    })
    insertPullRequest(database, {
      id: 'open_uninvolved',
      isAuthor: false,
      state: 'OPEN',
      updatedAt: longAgo
    })

    database
      .insert(commits)
      .values([
        commitRow('commit_of_merged_old', 'merged_old', null),
        commitRow('commit_soft_deleted_old', 'open_involved', longAgo),
        commitRow('commit_soft_deleted_recent', 'open_involved', recently),
        commitRow('commit_live', 'open_involved', null)
      ])
      .run()
    database
      .insert(etags)
      .values({
        endpointType: 'commits',
        etag: '"abc"',
        id: 'etag_of_merged_old',
        resourceId: 'merged_old',
        validatedAt: longAgo
      })
      .run()

    const result = await Effect.runPromise(
      Effect.provide(
        pruneDatabase({
          activePullRequestIds: new Set(['merged_open_in_ui']),
          now
        }),
        DatabaseLive
      )
    )

    expect({ remaining: remaining(database), result }).toEqual({
      remaining: {
        commits: ['commit_live', 'commit_soft_deleted_recent'],
        etags: [],
        pullRequests: [
          'merged_open_in_ui',
          'merged_recent',
          'merged_viewed_recently',
          'open_involved'
        ]
      },
      result: {
        deletedPullRequestIds: [
          'merged_old',
          'closed_old_hidden',
          'open_uninvolved'
        ],
        softDeletedRowsRemoved: 1
      }
    })
  })
})
