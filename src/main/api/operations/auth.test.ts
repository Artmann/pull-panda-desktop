import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { OctokitError } from '../errors'
import { AuthStore } from '../../services/auth-store'
import { GitHubAuth } from '../../services/github-auth'
import { onSessionExpired, resetSessionExpired } from '../../session-expiry'
import { getCurrentUser } from './auth'

const getAuthenticatedUser = vi.fn()

const layer = Layer.mergeAll(
  Layer.succeed(AuthStore, {
    clear: Effect.void,
    load: Effect.succeed('stored-token'),
    save: () => Effect.void
  }),
  Layer.succeed(GitHubAuth, {
    getAuthenticatedUser: (token) =>
      Effect.suspend(() => getAuthenticatedUser(token)),
    pollForToken: () => Effect.die('not used'),
    requestDeviceCode: Effect.die('not used')
  })
)

const runGetCurrentUser = () =>
  Effect.runPromise(getCurrentUser.pipe(Effect.provide(layer)))

describe('getCurrentUser', () => {
  const listener = vi.fn()

  beforeEach(() => {
    getAuthenticatedUser.mockReset()
    listener.mockReset()
    resetSessionExpired()
    onSessionExpired(listener)
  })

  it('returns the signed-in user', async () => {
    getAuthenticatedUser.mockReturnValue(
      Effect.succeed({
        avatarUrl: 'https://example.com/octocat.png',
        login: 'octocat',
        name: 'Mona'
      })
    )

    expect(await runGetCurrentUser()).toEqual({
      avatar_url: 'https://example.com/octocat.png',
      login: 'octocat',
      name: 'Mona'
    })
    expect(listener).not.toHaveBeenCalled()
  })

  it('reports an expired session when GitHub rejects the token', async () => {
    getAuthenticatedUser.mockReturnValue(
      Effect.fail(
        new OctokitError({
          message: 'Bad credentials',
          operation: 'users.getAuthenticated',
          status: 401
        })
      )
    )

    expect(await runGetCurrentUser()).toEqual(null)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('does not report an expired session when GitHub is unreachable', async () => {
    getAuthenticatedUser.mockReturnValue(
      Effect.fail(
        new OctokitError({
          message: 'getaddrinfo ENOTFOUND api.github.com',
          operation: 'users.getAuthenticated',
          status: 500
        })
      )
    )

    expect(await runGetCurrentUser()).toEqual(null)
    expect(listener).not.toHaveBeenCalled()
  })
})
