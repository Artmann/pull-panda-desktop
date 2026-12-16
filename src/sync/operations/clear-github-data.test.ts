import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  type InMemoryDatabase,
  makeInMemoryDatabase
} from '../../database/__test-helpers__/in-memory-database'
import {
  commits,
  etags,
  inaccessibleRepositories,
  pullRequests
} from '../../database/schema'
import { createPullRequestFixture } from '../../main/api/operations/__test-helpers__/fixtures'
import { DatabaseLive } from '../services/database'
import { clearGitHubData } from './clear-github-data'

const mocks = vi.hoisted(() => ({
  database: { current: null as unknown }
}))

vi.mock('../../database', () => ({
  getDatabase: () => mocks.database.current,
  isDatabaseInitialized: () => true
}))

function countRows(database: InMemoryDatabase) {
  return {
    commits: database.select().from(commits).all().length,
    etags: database.select().from(etags).all().length,
    inaccessibleRepositories: database
      .select()
      .from(inaccessibleRepositories)
      .all().length,
    pullRequests: database.select().from(pullRequests).all().length
  }
}

describe('clearGitHubData', () => {
  let database: InMemoryDatabase

  beforeEach(async () => {
    database = await makeInMemoryDatabase()
    mocks.database.current = database

    database
      .insert(pullRequests)
      .values(
        createPullRequestFixture({
          hiddenAt: '2026-01-01T00:00:00Z',
          id: 'pr_1'
        })
      )
      .run()
    database
      .insert(commits)
      .values({
        authorAvatarUrl: null,
        authorLogin: null,
        deletedAt: null,
        gitHubCreatedAt: null,
        gitHubId: 'sha-a',
        hash: 'sha-a',
        id: 'commit-sha-a',
        linesAdded: null,
        linesRemoved: null,
        message: 'message',
        pullRequestId: 'pr_1',
        syncedAt: '2026-01-01T00:00:00Z',
        url: null
      })
      .run()
    database
      .insert(etags)
      .values({
        endpointType: 'pull_request',
        etag: '"abc"',
        id: 'etag-1',
        resourceId: 'pr_1',
        validatedAt: '2026-01-01T00:00:00Z'
      })
      .run()
    database
      .insert(inaccessibleRepositories)
      .values({
        detectedAt: '2026-01-01T00:00:00Z',
        id: 'acme/secret',
        name: 'secret',
        owner: 'acme'
      })
      .run()
  })

  it('deletes everything synced for the signed-out account', async () => {
    await Effect.runPromise(Effect.provide(clearGitHubData, DatabaseLive))

    expect(countRows(database)).toEqual({
      commits: 0,
      etags: 0,
      inaccessibleRepositories: 0,
      pullRequests: 0
    })
  })
})
