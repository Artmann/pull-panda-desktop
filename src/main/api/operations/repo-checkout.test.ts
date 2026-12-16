import { Effect, Either, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ValidationError } from '../errors'
import { Git } from '../../services/git'
import { setRepoPath } from '../../connected-repos'
import { setConnectedRepo } from './repo-checkout'

vi.mock('../../connected-repos', () => ({
  loadAll: vi.fn(),
  removeRepoPath: vi.fn(),
  setRepoPath: vi.fn()
}))

const verifyRepo = vi.fn()

const gitLayer = Layer.succeed(Git, {
  checkoutPullRequestBranch: () => Effect.die('not used'),
  cloneRepo: () => Effect.die('not used'),
  verifyRepo: (input) => Effect.sync(() => verifyRepo(input))
})

const runSetConnectedRepo = (localPath: string) =>
  Effect.runPromise(
    setConnectedRepo({ fullName: 'octocat/demo', localPath }).pipe(
      Effect.either,
      Effect.provide(gitLayer)
    )
  )

describe('setConnectedRepo', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('stores the path when it verifies as a clone of the repository', async () => {
    verifyRepo.mockReturnValue({ ok: true })

    const result = await runSetConnectedRepo('/home/octocat/demo')

    expect(result).toEqual(Either.right({ success: true }))
    expect(verifyRepo).toHaveBeenCalledWith({
      fullName: 'octocat/demo',
      localPath: '/home/octocat/demo'
    })
    expect(setRepoPath).toHaveBeenCalledWith(
      'octocat/demo',
      '/home/octocat/demo'
    )
  })

  it('refuses to store a path that fails verification', async () => {
    verifyRepo.mockReturnValue({
      ok: false,
      reason: 'Network folders are not supported.'
    })

    const result = await runSetConnectedRepo('\\\\attacker\\share')

    expect(result).toEqual(
      Either.left(
        new ValidationError({
          field: 'localPath',
          message: 'Network folders are not supported.'
        })
      )
    )
    expect(setRepoPath).not.toHaveBeenCalled()
  })
})
