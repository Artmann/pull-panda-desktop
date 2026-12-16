import { Effect } from 'effect'
import { eq } from 'drizzle-orm'

import type { getDatabase } from '../../database'
import { syncState } from '../../database/schema'
import { Database } from '../services/database'

const listSyncKey = 'pull-request-list'

type DrizzleDb = ReturnType<typeof getDatabase>

// Remembers that a pull request list sync finished, so the next launch knows
// an empty list means "nothing open" rather than "not synced yet".
export const markListSynced = (completedAt: string) =>
  Effect.gen(function* () {
    const database = yield* Database

    yield* database.use('markListSynced', (db) =>
      db
        .insert(syncState)
        .values({ completedAt, key: listSyncKey })
        .onConflictDoUpdate({ set: { completedAt }, target: syncState.key })
        .run()
    )
  })

// When the pull request list last finished syncing for the signed-in account,
// or null when it never has.
export function readListSyncedAt(db: DrizzleDb): string | null {
  const row = db
    .select()
    .from(syncState)
    .where(eq(syncState.key, listSyncKey))
    .get()

  return row?.completedAt ?? null
}
