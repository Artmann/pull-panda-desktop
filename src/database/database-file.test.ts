import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  openWithRecovery,
  temporaryPathOf,
  writeFileAtomically
} from './database-file'

let directory: string
let databasePath: string

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-panda-db-'))
  databasePath = path.join(directory, 'pull-panda.db')
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(directory, { force: true, recursive: true })
})

describe('writeFileAtomically', () => {
  it('replaces the existing file and leaves no temporary file', () => {
    fs.writeFileSync(databasePath, 'old contents')

    writeFileAtomically(databasePath, Buffer.from('new contents'))

    expect(fs.readFileSync(databasePath, 'utf-8')).toEqual('new contents')
    expect(fs.readdirSync(directory)).toEqual(['pull-panda.db'])
  })

  it('keeps the previous file when writing the new data fails', () => {
    fs.writeFileSync(databasePath, 'old contents')
    vi.spyOn(fs, 'writeSync').mockImplementation(() => {
      throw new Error('disk full')
    })

    expect(() =>
      writeFileAtomically(databasePath, Buffer.from('new contents'))
    ).toThrow('disk full')
    expect(fs.readFileSync(databasePath, 'utf-8')).toEqual('old contents')
  })

  it('retries a rename that a scanner briefly blocks', () => {
    const renameSync = fs.renameSync.bind(fs)
    const busy = Object.assign(new Error('busy'), { code: 'EBUSY' })
    const rename = vi
      .spyOn(fs, 'renameSync')
      .mockImplementationOnce(() => {
        throw busy
      })
      .mockImplementation(renameSync)

    writeFileAtomically(databasePath, Buffer.from('contents'))

    expect(rename).toHaveBeenCalledTimes(2)
    expect(fs.readFileSync(databasePath, 'utf-8')).toEqual('contents')
  })

  it('gives up on a rename that keeps failing', () => {
    const denied = Object.assign(new Error('denied'), { code: 'EPERM' })

    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw denied
    })

    expect(() =>
      writeFileAtomically(databasePath, Buffer.from('contents'))
    ).toThrow('denied')
  })
})

describe('openWithRecovery', () => {
  const now = () => new Date('2026-01-02T03:04:05.678Z')

  it('opens an empty database when there is no file', () => {
    const open = vi.fn((contents: Buffer | null) => contents)

    expect(openWithRecovery(databasePath, { now, open })).toEqual(null)
  })

  it('passes the file contents to open', () => {
    fs.writeFileSync(databasePath, 'contents')

    const result = openWithRecovery(databasePath, {
      now,
      open: (contents) => contents?.toString('utf-8')
    })

    expect(result).toEqual('contents')
  })

  it('removes a temporary file left by a crashed save', () => {
    fs.writeFileSync(databasePath, 'contents')
    fs.writeFileSync(temporaryPathOf(databasePath), 'half written')

    openWithRecovery(databasePath, { now, open: () => 'opened' })

    expect(fs.readdirSync(directory)).toEqual(['pull-panda.db'])
  })

  it('moves a file that fails to open aside and starts fresh', () => {
    const onRecovered = vi.fn()
    const failure = new Error('file is not a database')

    fs.writeFileSync(databasePath, 'garbage')

    const result = openWithRecovery(databasePath, {
      now,
      onRecovered,
      open: (contents) => {
        if (contents) {
          throw failure
        }

        return 'fresh'
      }
    })

    const corruptPath = `${databasePath}.corrupt-2026-01-02T03-04-05-678Z`

    expect(result).toEqual('fresh')
    expect(fs.readdirSync(directory)).toEqual([path.basename(corruptPath)])
    expect(fs.readFileSync(corruptPath, 'utf-8')).toEqual('garbage')
    expect(onRecovered).toHaveBeenCalledWith(corruptPath, failure)
  })

  it('throws when even a fresh database fails to open', () => {
    fs.writeFileSync(databasePath, 'garbage')

    expect(() =>
      openWithRecovery(databasePath, {
        now,
        open: () => {
          throw new Error('broken migration')
        }
      })
    ).toThrow('broken migration')
  })
})
