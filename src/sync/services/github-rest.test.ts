import { RequestError } from '@octokit/request-error'
import { Effect, Either, Layer, Option, Schema } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ForbiddenError,
  HttpError,
  NetworkError,
  NotFoundError,
  PermissionError,
  PrimaryRateLimitError,
  SecondaryRateLimitError,
  UnauthenticatedError
} from '../errors'
import {
  onSessionExpired,
  resetSessionExpired
} from '../../main/session-expiry'
import { EtagStore } from './etag-store'
import { classifyRestError, GitHubRest, GitHubRestLive } from './github-rest'
import { RateLimitTracker } from './rate-limit-tracker'
import { RequestBroker } from './request-broker'
import { TokenProvider } from './token-provider'

const octokitRequest = vi.hoisted(() => vi.fn())

vi.mock('@octokit/rest', () => ({
  Octokit: class {
    request = octokitRequest
  }
}))

const route = 'GET /repos/{owner}/{repo}/pulls'

const makeRequestError = (
  message: string,
  status: number,
  headers: Record<string, string> = {}
) =>
  new RequestError(message, status, {
    request: {
      headers: {},
      method: 'GET',
      url: 'https://api.github.com/test'
    },
    response: {
      data: {},
      headers,
      status,
      url: 'https://api.github.com/test'
    }
  })

describe('classifyRestError', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('classifies a 403 secondary rate limit using the retry-after header', () => {
    const error = makeRequestError(
      'You have exceeded a secondary rate limit.',
      403,
      { 'retry-after': '5' }
    )

    const result = classifyRestError(error, route)

    expect(result).toEqual(
      new SecondaryRateLimitError({ kind: 'rest', retryAfterMs: 5000 })
    )
  })

  it('falls back to 30 seconds when a secondary rate limit has no retry-after header', () => {
    const error = makeRequestError(
      'You have exceeded a secondary rate limit.',
      403
    )

    const result = classifyRestError(error, route)

    expect(result).toEqual(
      new SecondaryRateLimitError({ kind: 'rest', retryAfterMs: 30_000 })
    )
  })

  it('classifies a 403 rate-limit message as a primary rate limit using the reset header', () => {
    const error = makeRequestError('API rate limit exceeded for user.', 403, {
      'x-ratelimit-reset': '1750000000'
    })

    const result = classifyRestError(error, route)

    expect(result).toEqual(
      new PrimaryRateLimitError({ kind: 'rest', resetAt: 1750000000 })
    )
  })

  it('classifies a 403 with zero remaining requests as a primary rate limit', () => {
    const error = makeRequestError('Forbidden', 403, {
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': '1750000000'
    })

    const result = classifyRestError(error, route)

    expect(result).toEqual(
      new PrimaryRateLimitError({ kind: 'rest', resetAt: 1750000000 })
    )
  })

  it('falls back to one minute from now when the reset header is missing', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-11T12:00:00Z'))

    const error = makeRequestError('API rate limit exceeded for user.', 403)
    const result = classifyRestError(error, route)

    expect(result).toEqual(
      new PrimaryRateLimitError({
        kind: 'rest',
        resetAt: Math.floor(Date.now() / 1000) + 60
      })
    )
  })

  it('classifies a 429 as a secondary rate limit', () => {
    const error = makeRequestError('Too many requests', 429, {
      'retry-after': '10'
    })

    const result = classifyRestError(error, route)

    expect(result).toEqual(
      new SecondaryRateLimitError({ kind: 'rest', retryAfterMs: 10_000 })
    )
  })

  it('classifies a 401 as an UnauthenticatedError', () => {
    const error = makeRequestError('Bad credentials', 401)

    const result = classifyRestError(error, route)

    expect(result).toEqual(
      new UnauthenticatedError({ message: 'Bad credentials' })
    )
  })

  it('classifies a 404 as a NotFoundError', () => {
    const error = makeRequestError('Not Found', 404)

    const result = classifyRestError(error, route)

    expect(result).toEqual(new NotFoundError({ route, resourceId: null }))
  })

  it('prefers NotFoundError over PermissionError for a 404 with a permission message', () => {
    const error = makeRequestError(
      'Resource not accessible by integration',
      404
    )

    const result = classifyRestError(error, route)

    expect(result).toEqual(new NotFoundError({ route, resourceId: null }))
  })

  it('classifies a resource-not-accessible message as a PermissionError', () => {
    const error = makeRequestError(
      'Resource not accessible by integration',
      403
    )

    const result = classifyRestError(error, route)

    expect(result).toEqual(
      new PermissionError({
        route,
        message: 'Resource not accessible by integration'
      })
    )
  })

  it('classifies other 403s as a ForbiddenError', () => {
    const error = makeRequestError('Must have admin rights', 403)

    const result = classifyRestError(error, route)

    expect(result).toEqual(
      new ForbiddenError({ route, message: 'Must have admin rights' })
    )
  })

  it('classifies other statuses as an HttpError', () => {
    const error = makeRequestError('Server Error', 500)

    const result = classifyRestError(error, route)

    expect(result).toEqual(
      new HttpError({ route, status: 500, message: 'Server Error' })
    )
  })

  it('classifies non-RequestError values as a NetworkError', () => {
    const cause = new Error('socket hang up')

    const result = classifyRestError(cause, route)

    expect(result).toEqual(new NetworkError({ route, cause }))
  })
})

describe('GitHubRest', () => {
  const dependencies = Layer.mergeAll(
    Layer.succeed(EtagStore, {
      get: () => Effect.die('not used'),
      remove: () => Effect.void,
      set: () => Effect.void
    }),
    Layer.succeed(RateLimitTracker, {
      lowBudgetResumeAt: () => Effect.succeed(null),
      updateFromHeaders: () => Effect.void
    } as unknown as RateLimitTracker['Type']),
    Layer.succeed(RequestBroker, {
      pauseUntil: () => Effect.void,
      recordCost: () => Effect.void,
      withSlot: (_kind: unknown, effect: unknown) => effect
    } as unknown as RequestBroker['Type']),
    Layer.succeed(TokenProvider, { getToken: Effect.succeed('revoked-token') })
  )

  const request = Effect.flatMap(GitHubRest, (rest) =>
    rest.request('GET /user', {}, Schema.Unknown)
  ).pipe(
    Effect.either,
    Effect.provide(GitHubRestLive),
    Effect.provide(dependencies)
  )

  const listener = vi.fn()

  beforeEach(() => {
    octokitRequest.mockReset()
    listener.mockReset()
    resetSessionExpired()
    onSessionExpired(listener)
  })

  it('reports an expired session once when several requests get a 401', async () => {
    octokitRequest.mockRejectedValue(makeRequestError('Bad credentials', 401))

    const results = await Effect.runPromise(
      Effect.all([request, request, request], { concurrency: 'unbounded' })
    )

    expect(results).toEqual([
      Either.left(new UnauthenticatedError({ message: 'Bad credentials' })),
      Either.left(new UnauthenticatedError({ message: 'Bad credentials' })),
      Either.left(new UnauthenticatedError({ message: 'Bad credentials' }))
    ])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('does not report an expired session for other errors', async () => {
    octokitRequest.mockRejectedValue(makeRequestError('Not Found', 404))

    await Effect.runPromise(request)

    expect(listener).not.toHaveBeenCalled()
  })
})

describe('GitHubRest ETags', () => {
  const etagKey = { endpointType: 'commits', resourceId: 'PR_1' }

  const makeDependencies = (savedEtags: string[]) =>
    Layer.mergeAll(
      Layer.succeed(EtagStore, {
        get: () => Effect.succeed(Option.none()),
        remove: () => Effect.void,
        set: (_key, etag) =>
          Effect.sync(() => {
            savedEtags.push(etag)
          })
      }),
      Layer.succeed(RateLimitTracker, {
        lowBudgetResumeAt: () => Effect.succeed(null),
        updateFromHeaders: () => Effect.void
      } as unknown as RateLimitTracker['Type']),
      Layer.succeed(RequestBroker, {
        pauseUntil: () => Effect.void,
        recordCost: () => Effect.void,
        withSlot: (_kind: unknown, effect: unknown) => effect
      } as unknown as RequestBroker['Type']),
      Layer.succeed(TokenProvider, { getToken: Effect.succeed('token') })
    )

  beforeEach(() => {
    octokitRequest.mockReset()
    octokitRequest.mockResolvedValue({
      data: [],
      headers: { etag: '"abc"', 'last-modified': 'yesterday' }
    })
  })

  it('saves the response ETag when the caller does not take it', async () => {
    const savedEtags: string[] = []

    await Effect.runPromise(
      Effect.flatMap(GitHubRest, (rest) =>
        rest.request(route, {}, Schema.Unknown, { etagKey })
      ).pipe(
        Effect.provide(GitHubRestLive),
        Effect.provide(makeDependencies(savedEtags))
      )
    )

    expect(savedEtags).toEqual(['"abc"'])
  })

  it('hands the response ETag to onEtag instead of saving it', async () => {
    const savedEtags: string[] = []
    const reportedEtags: unknown[] = []

    await Effect.runPromise(
      Effect.flatMap(GitHubRest, (rest) =>
        rest.request(route, {}, Schema.Unknown, {
          etagKey,
          onEtag: (etag) => {
            reportedEtags.push(etag)
          }
        })
      ).pipe(
        Effect.provide(GitHubRestLive),
        Effect.provide(makeDependencies(savedEtags))
      )
    )

    expect(savedEtags).toEqual([])
    expect(reportedEtags).toEqual([
      { etag: '"abc"', lastModified: 'yesterday' }
    ])
  })
})
