import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  type InMemoryDatabase,
  makeInMemoryDatabase
} from '../../database/__test-helpers__/in-memory-database'
import { DatabaseLive } from '../services/database'
import { clearGitHubData } from './clear-github-data'
import { markListSynced, readListSyncedAt } from './list-sync-state'

const mocks = vi.hoisted(() => ({
  database: { current: null as unknown }
}))

vi.mock('../../database', () => ({
  getDatabase: () => mocks.database.current,
  isDatabaseInitialized: () => true
}))

const run = <A, E>(effect: Effect.Effect<A, E, never>) =>
  Effect.runPromise(effect)

describe('list sync state', () => {
  let database: InMemoryDatabase

  beforeEach(async () => {
    database = await makeInMemoryDatabase()
    mocks.database.current = database
  })

  it('has no sync time before the list has ever synced', () => {
    expect(readListSyncedAt(database)).toEqual(null)
  })

  it('remembers when the list last finished syncing', async () => {
    await run(
      markListSynced('2026-01-01T00:00:00Z').pipe(Effect.provide(DatabaseLive))
    )
    await run(
      markListSynced('2026-01-02T00:00:00Z').pipe(Effect.provide(DatabaseLive))
    )

    expect(readListSyncedAt(database)).toEqual('2026-01-02T00:00:00Z')
  })

  it('forgets the sync time when GitHub data is cleared on sign-out', async () => {
    await run(
      markListSynced('2026-01-01T00:00:00Z').pipe(Effect.provide(DatabaseLive))
    )
    await run(clearGitHubData.pipe(Effect.provide(DatabaseLive)))

    expect(readListSyncedAt(database)).toEqual(null)
  })
})
