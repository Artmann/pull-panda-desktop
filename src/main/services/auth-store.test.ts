import path from 'node:path'
import { Effect } from 'effect'
import { safeStorage } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AuthStore } from './auth-store'

const fsMocks = vi.hoisted(() => ({
  chmodSync: vi.fn(),
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  unlinkSync: vi.fn(),
  writeFileSync: vi.fn()
}))

vi.mock('node:fs', () => ({ default: fsMocks }))

const plainPath = path.join('', 'github-token.txt')

// The token is cached at module level, so every test loads a fresh copy of
// the module to start from an empty cache.
const runWithStore = async <A, E>(
  use: (store: AuthStore['Type']) => Effect.Effect<A, E>
) => {
  const { AuthStore, AuthStoreLive } = await import('./auth-store')

  return Effect.runPromise(
    Effect.flatMap(AuthStore, use).pipe(Effect.provide(AuthStoreLive))
  )
}

describe('AuthStore without safeStorage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.resetModules()
    vi.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(false)
  })

  it('writes the plain-text token readable by the owner only', async () => {
    await runWithStore((store) => store.save('secret-token'))

    expect({
      chmod: fsMocks.chmodSync.mock.calls,
      write: fsMocks.writeFileSync.mock.calls
    }).toEqual({
      chmod: [[plainPath, 0o600]],
      write: [[plainPath, 'secret-token', { mode: 0o600 }]]
    })
  })

  it('tightens the permissions of an existing plain-text token on load', async () => {
    fsMocks.existsSync.mockImplementation(
      (candidate: string) => candidate === plainPath
    )
    fsMocks.readFileSync.mockReturnValue('secret-token\n')

    const token = await runWithStore((store) => store.load)

    expect({ chmod: fsMocks.chmodSync.mock.calls, token }).toEqual({
      chmod: [[plainPath, 0o600]],
      token: 'secret-token'
    })
  })

  it('still loads the token when the permissions cannot be changed', async () => {
    fsMocks.existsSync.mockImplementation(
      (candidate: string) => candidate === plainPath
    )
    fsMocks.readFileSync.mockReturnValue('secret-token')
    fsMocks.chmodSync.mockImplementation(() => {
      throw new Error('EPERM')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const token = await runWithStore((store) => store.load)

    expect(token).toEqual('secret-token')
  })

  it('reads the token from disk only once', async () => {
    fsMocks.existsSync.mockImplementation(
      (candidate: string) => candidate === plainPath
    )
    fsMocks.readFileSync.mockReturnValue('secret-token')

    const tokens = await runWithStore((store) =>
      Effect.all([store.load, store.load, store.load])
    )

    expect({
      reads: fsMocks.readFileSync.mock.calls.length,
      tokens
    }).toEqual({
      reads: 1,
      tokens: ['secret-token', 'secret-token', 'secret-token']
    })
  })

  it('serves the saved and cleared token without reading the disk', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const tokens = await runWithStore((store) =>
      Effect.gen(function* () {
        yield* store.save('new-token')
        const saved = yield* store.load
        yield* store.clear
        const cleared = yield* store.load

        return [saved, cleared]
      })
    )

    expect({
      reads: fsMocks.readFileSync.mock.calls.length,
      tokens
    }).toEqual({ reads: 0, tokens: ['new-token', null] })
  })
})
