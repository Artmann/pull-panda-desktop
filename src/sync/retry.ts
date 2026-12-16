import { Clock, Duration, Effect } from 'effect'

import { type GitHubTransportError, type HttpError } from './errors'

const maxNetworkRetries = 3
const maxRateLimitRetries = 3
const networkBaseDelayMs = 1000
const networkMaxDelayMs = 30_000
const rateLimitJitterMs = 5000
const rateLimitSafetyBufferMs = 1000
const retryableHttpStatuses = new Set([502, 503, 504])

function networkBackoffDelay(attempt: number): number {
  const exponential = networkBaseDelayMs * Math.pow(2, attempt)
  const jitter = 0.5 + Math.random() * 0.5

  return Math.min(networkMaxDelayMs, Math.round(exponential * jitter))
}

// Spreads requests that hit the same limit over a few seconds, so they don't
// all wake up and retry at the same moment.
function withRateLimitJitter(waitMs: number): number {
  return waitMs + Math.round(Math.random() * rateLimitJitterMs)
}

function primaryRateLimitDelay(resetAtSeconds: number): number {
  const remainingMs = resetAtSeconds * 1000 - Date.now()

  return withRateLimitJitter(
    Math.max(rateLimitSafetyBufferMs, remainingMs + rateLimitSafetyBufferMs)
  )
}

export function secondaryRateLimitDelay(retryAfterMs: number): number {
  return withRateLimitJitter(retryAfterMs + rateLimitSafetyBufferMs)
}

function isRetryableHttpError(error: HttpError): boolean {
  return retryableHttpStatuses.has(error.status)
}

export interface RetryOptions {
  // Called with the epoch milliseconds the rate limit lifts, so other
  // requests can pause instead of each discovering the limit.
  readonly onRateLimited?: (untilMs: number) => Effect.Effect<void>
  // When false, rate-limit errors fail straight away instead of waiting.
  // Used for requests a person is waiting on.
  readonly retryRateLimits?: boolean
}

interface Attempts {
  readonly network: number
  readonly rateLimit: number
}

export function retryTransport<A, R>(
  effect: Effect.Effect<A, GitHubTransportError, R>,
  options: RetryOptions = {}
): Effect.Effect<A, GitHubTransportError, R> {
  const retryRateLimits = options.retryRateLimits ?? true

  const waitForRateLimit = (
    error: GitHubTransportError,
    waitMs: number,
    attempts: Attempts,
    message: string
  ): Effect.Effect<A, GitHubTransportError, R> => {
    const onRateLimited = options.onRateLimited
    const notify = onRateLimited
      ? Effect.flatMap(Clock.currentTimeMillis, (now) =>
          onRateLimited(now + waitMs)
        )
      : Effect.void

    if (!retryRateLimits || attempts.rateLimit >= maxRateLimitRetries) {
      return notify.pipe(Effect.zipRight(Effect.fail(error)))
    }

    return notify.pipe(
      Effect.zipRight(
        Effect.logInfo(
          `[Retry] ${message}, waiting ${Math.ceil(waitMs / 1000)}s.`
        )
      ),
      Effect.zipRight(Effect.sleep(Duration.millis(waitMs))),
      Effect.zipRight(
        Effect.suspend(() =>
          attempt({ ...attempts, rateLimit: attempts.rateLimit + 1 })
        )
      )
    )
  }

  const retryWithBackoff = (
    error: GitHubTransportError,
    attempts: Attempts
  ): Effect.Effect<A, GitHubTransportError, R> => {
    if (attempts.network >= maxNetworkRetries) {
      return Effect.fail(error)
    }

    const waitMs = networkBackoffDelay(attempts.network)

    return Effect.sleep(Duration.millis(waitMs)).pipe(
      Effect.zipRight(
        Effect.suspend(() =>
          attempt({ ...attempts, network: attempts.network + 1 })
        )
      )
    )
  }

  const attempt = (
    attempts: Attempts
  ): Effect.Effect<A, GitHubTransportError, R> =>
    effect.pipe(
      Effect.catchTag('PrimaryRateLimitError', (error) =>
        waitForRateLimit(
          error,
          primaryRateLimitDelay(error.resetAt),
          attempts,
          `${error.kind} primary rate limit hit`
        )
      ),
      Effect.catchTag('SecondaryRateLimitError', (error) =>
        waitForRateLimit(
          error,
          secondaryRateLimitDelay(error.retryAfterMs),
          attempts,
          `${error.kind} secondary rate limit hit`
        )
      ),
      Effect.catchTag('NetworkError', (error) =>
        retryWithBackoff(error, attempts)
      ),
      Effect.catchTag('HttpError', (error) =>
        isRetryableHttpError(error)
          ? retryWithBackoff(error, attempts)
          : Effect.fail(error)
      )
    )

  return attempt({ network: 0, rateLimit: 0 })
}
