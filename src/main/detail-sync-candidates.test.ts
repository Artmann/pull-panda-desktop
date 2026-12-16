import { beforeEach, describe, expect, it } from 'vitest'

import {
  type InMemoryDatabase,
  makeInMemoryDatabase
} from '../database/__test-helpers__/in-memory-database'
import { pullRequests } from '../database/schema'
import { createPullRequestFixture } from './api/operations/__test-helpers__/fixtures'
import { loadDetailSyncCandidates } from './detail-sync-candidates'

describe('loadDetailSyncCandidates', () => {
  let database: InMemoryDatabase

  beforeEach(async () => {
    database = await makeInMemoryDatabase()
  })

  it('reads only open pull requests that are due, never synced first', () => {
    database
      .insert(pullRequests)
      .values([
        createPullRequestFixture({
          detailsSyncedAt: '2026-01-01T00:00:00Z',
          fingerprint: 'new',
          detailsFingerprint: 'old',
          id: 'changed',
          number: 1,
          state: 'OPEN'
        }),
        createPullRequestFixture({ id: 'new', number: 2, state: 'OPEN' }),
        createPullRequestFixture({ id: 'merged', number: 3, state: 'MERGED' })
      ])
      .run()

    const candidates = loadDetailSyncCandidates(
      database,
      new Set(),
      false
    )

    expect(candidates).toEqual([
      {
        detailsFingerprint: null,
        detailsSyncedAt: null,
        detailsUpdatedAt: null,
        fingerprint: null,
        id: 'new',
        number: 2,
        repositoryName: 'demo',
        repositoryOwner: 'octocat',
        state: 'OPEN',
        updatedAt: '2026-01-01T00:00:00Z'
      },
      {
        detailsFingerprint: 'old',
        detailsSyncedAt: '2026-01-01T00:00:00Z',
        detailsUpdatedAt: null,
        fingerprint: 'new',
        id: 'changed',
        number: 1,
        repositoryName: 'demo',
        repositoryOwner: 'octocat',
        state: 'OPEN',
        updatedAt: '2026-01-01T00:00:00Z'
      }
    ])
  })
})
