import { Effect, Either, Fiber, Ref, TestClock, TestContext } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  HttpError,
  SecondaryRateLimitError,
  type GitHubTransportError
} from './errors'
import { retryTransport, secondaryRateLimitDelay } from './retry'

const serverError = (status: number) =>
  new HttpError({ route: 'graphql', status, message: 'Bad gateway' })

const secondaryRateLimit = new SecondaryRateLimitError({
  kind: 'graphql',
  retryAfterMs: 1000
})

// Runs `retryTransport` over an effect that fails with the given errors in
// order and then succeeds, advancing the test clock past every wait.
const runWithFailures = (
  failures: ReadonlyArray<GitHubTransportError>,
  options: Parameters<typeof retryTransport>[1] = {}
) =>
  Effect.gen(function* () {
    const attempts = yield* Ref.make(0)

    const request = Effect.flatMap(
      Ref.getAndUpdate(attempts, (count) => count + 1),
      (attempt) => {
        const failure = failures[attempt]

        return failure ? Effect.fail(failure) : Effect.succeed('ok')
      }
    )

    const fiber = yield* Effect.fork(
      Effect.either(retryTransport(request, options))
    )

    yield* TestClock.adjust('10 hours')

    const result = yield* Fiber.join(fiber)

    return { attempts: yield* Ref.get(attempts), result }
  }).pipe(Effect.provide(TestContext.TestContext), Effect.runPromise)

describe('retryTransport', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('retries 502, 503 and 504 responses until they succeed', async () => {
    const result = await runWithFailures([
      serverError(502),
      serverError(503),
      serverError(504)
    ])

    expect(result).toEqual({ attempts: 4, result: Either.right('ok') })
  })

  it('gives up on server errors after three retries', async () => {
    const result = await runWithFailures([
      serverError(503),
      serverError(503),
      serverError(503),
      serverError(503)
    ])

    expect(result).toEqual({
      attempts: 4,
      result: Either.left(serverError(503))
    })
  })

  it('does not retry other HTTP errors', async () => {
    const result = await runWithFailures([serverError(500)])

    expect(result).toEqual({
      attempts: 1,
      result: Either.left(serverError(500))
    })
  })

  it('gives up on rate limits after three retries', async () => {
    const result = await runWithFailures(
      Array.from({ length: 10 }, () => secondaryRateLimit)
    )

    expect(result).toEqual({
      attempts: 4,
      result: Either.left(secondaryRateLimit)
    })
  })

  it('reports when the rate limit lifts so other requests can pause', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)

    const pausedUntil: number[] = []

    const result = await runWithFailures([secondaryRateLimit], {
      onRateLimited: (untilMs) =>
        Effect.sync(() => {
          pausedUntil.push(untilMs)
        })
    })

    expect({ pausedUntil, result }).toEqual({
      pausedUntil: [2000],
      result: { attempts: 2, result: Either.right('ok') }
    })
  })

  it('fails a rate-limited request straight away when retries are off', async () => {
    const result = await runWithFailures([secondaryRateLimit], {
      retryRateLimits: false
    })

    expect(result).toEqual({
      attempts: 1,
      result: Either.left(secondaryRateLimit)
    })
  })
})

describe('secondaryRateLimitDelay', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('adds up to five seconds of jitter on top of retry-after', () => {
    const random = vi.spyOn(Math, 'random')

    random.mockReturnValueOnce(0).mockReturnValueOnce(1)

    expect([
      secondaryRateLimitDelay(1000),
      secondaryRateLimitDelay(1000)
    ]).toEqual([2000, 7000])
  })
})
