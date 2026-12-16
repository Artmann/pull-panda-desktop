import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  loadSqlJs,
  migrationsFolder
} from './__test-helpers__/in-memory-database'

interface JournalEntry {
  idx: number
  tag: string
}

const journal = JSON.parse(
  fs.readFileSync(path.join(migrationsFolder, 'meta', '_journal.json'), 'utf8')
) as { entries: ReadonlyArray<JournalEntry> }

const statementsOf = (tag: string): ReadonlyArray<string> =>
  fs
    .readFileSync(path.join(migrationsFolder, `${tag}.sql`), 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0)

// Applies the migrations whose index is in [from, to] to a raw sql.js database.
const applyMigrations = (
  database: { run: (sql: string) => unknown },
  from: number,
  to: number
) => {
  for (const entry of journal.entries) {
    if (entry.idx < from || entry.idx > to) {
      continue
    }

    for (const statement of statementsOf(entry.tag)) {
      database.run(statement)
    }
  }
}

const migrationIndex = (tag: string): number => {
  const entry = journal.entries.find((candidate) => candidate.tag === tag)

  if (!entry) {
    throw new Error(`Missing migration ${tag}`)
  }

  return entry.idx
}

describe('0015_check_suite_id_unique_github_id', () => {
  it('keeps one row per check run before adding the unique index', async () => {
    const SQL = await loadSqlJs()
    const database = new SQL.Database()
    const index = migrationIndex('0015_check_suite_id_unique_github_id')

    applyMigrations(database, 0, index - 1)

    const insert = (
      id: string,
      gitHubId: string,
      syncedAt: string,
      deletedAt: string | null
    ) =>
      database.run(
        'INSERT INTO checks (id, github_id, pull_request_id, name, synced_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)',
        [id, gitHubId, 'PR_1', 'lint', syncedAt, deletedAt]
      )

    insert('deleted-old', '1', '2026-01-01', '2026-01-02')
    insert('live', '1', '2026-01-03', null)
    insert('deleted-newer', '1', '2026-01-04', '2026-01-05')
    insert('only-deleted-old', '2', '2026-01-01', '2026-01-02')
    insert('only-deleted-new', '2', '2026-01-05', '2026-01-06')

    applyMigrations(database, index, index)

    const [result] = database.exec('SELECT id FROM checks ORDER BY id')

    expect(result.values).toEqual([['live'], ['only-deleted-new']])
    expect(() => {
      insert('duplicate', '1', '2026-02-01', null)
    }).toThrow(/UNIQUE constraint failed/)
  })
})
