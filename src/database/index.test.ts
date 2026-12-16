import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { closeDatabase, getDatabase, initializeDatabase } from './index'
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

describe('closeDatabase', () => {
  it('saves the database to disk', async () => {
    await initializeDatabase({ databasePath })

    closeDatabase()

    expect(fs.readdirSync(directory)).toEqual(['pull-panda.db'])
  })
})
