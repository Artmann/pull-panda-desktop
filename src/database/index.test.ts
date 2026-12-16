import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { drizzle } from 'drizzle-orm/sql-js'
import initSqlJs from 'sql.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  closeDatabase,
  getDatabase,
  getWasmPath,
  initializeDatabase,
  saveDatabase
} from './index'
import { inaccessibleRepositories } from './schema'

let directory: string
let databasePath: string

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-panda-db-'))
  databasePath = path.join(directory, 'pull-panda.db')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  closeDatabase()
  vi.restoreAllMocks()
  fs.rmSync(directory, { force: true, recursive: true })
})

function insertRepository(name: string): void {
  getDatabase()
    .insert(inaccessibleRepositories)
    .values({
      detectedAt: '2026-01-01T00:00:00.000Z',
      id: `octo/${name}`,
      name,
      owner: 'octo'
    })
    .run()
}

// Reads the saved file with a separate sql.js instance, so the result shows
// what is on disk rather than what is in memory.
async function readSavedRepositoryNames(): Promise<string[]> {
  const SQL = await initSqlJs({ locateFile: () => getWasmPath() })
  const instance = new SQL.Database(fs.readFileSync(databasePath))
  const rows = drizzle(instance).select().from(inaccessibleRepositories).all()

  instance.close()

  return rows.map((row) => row.name)
}

describe('initializeDatabase', () => {
  it('starts with an empty database when the file is corrupt', async () => {
    fs.writeFileSync(databasePath, 'this is not a sqlite database')

    await initializeDatabase({ databasePath })

    const rows = getDatabase().select().from(inaccessibleRepositories).all()
    const corruptFiles = fs
      .readdirSync(directory)
      .filter((name) => name.startsWith('pull-panda.db.corrupt-'))

    expect(rows).toEqual([])
    expect(corruptFiles.length).toEqual(1)
  })
})

describe('saveDatabase', () => {
  it('persists writes made after an earlier save', async () => {
    await initializeDatabase({ databasePath })
    saveDatabase()

    // Each save is preceded by the same number of row changes. A check based
    // on SQLite's change counter skipped the second save, because exporting
    // resets that counter.
    insertRepository('first')
    saveDatabase()
    insertRepository('second')
    saveDatabase()

    expect(await readSavedRepositoryNames()).toEqual(['first', 'second'])
  })

  it('skips the save when nothing was written', async () => {
    await initializeDatabase({ databasePath })
    saveDatabase()
    getDatabase().select().from(inaccessibleRepositories).all()

    const openSync = vi.spyOn(fs, 'openSync')

    saveDatabase()

    expect(openSync).not.toHaveBeenCalled()
  })
})

describe('closeDatabase', () => {
  it('saves unsaved writes', async () => {
    await initializeDatabase({ databasePath })
    saveDatabase()
    insertRepository('first')

    closeDatabase()

    expect(await readSavedRepositoryNames()).toEqual(['first'])
  })
})
