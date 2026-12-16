import { Context, Effect, Layer, Ref } from 'effect'

import type { RequestKind } from '../errors'

interface RateLimitState {
  remaining: number
  limit: number
  resetAt: number
  lastUpdated: number
}

const lowQuotaThresholdPercent = 0.1
const resetSafetyBufferSeconds = 5

function thresholdFor(state: RateLimitState): number {
  return Math.max(state.limit * lowQuotaThresholdPercent, 5)
}

export class RateLimitTracker extends Context.Tag('sync/RateLimitTracker')<
  RateLimitTracker,
  {
    // Forgets the known budgets. Called when the account changes, since they
    // belonged to the previous account's token.
    readonly reset: Effect.Effect<void>
    readonly snapshot: (
      kind: RequestKind
    ) => Effect.Effect<RateLimitState | null>
    readonly updateFromHeaders: (
      kind: RequestKind,
      headers: Record<string, string>
    ) => Effect.Effect<void>
    readonly updateFromGraphQLRateLimit: (rateLimit: {
      remaining: number
      limit: number
      resetAt: string
    }) => Effect.Effect<void>
    readonly shouldPause: (kind: RequestKind) => Effect.Effect<boolean>
    // Epoch milliseconds background requests should wait for when the quota
    // is running low, or null when there is enough left.
    readonly lowBudgetResumeAt: (
      kind: RequestKind
    ) => Effect.Effect<number | null>
  }
>() {}

function parseHeaders(headers: Record<string, string>): RateLimitState | null {
  const remaining = headers['x-ratelimit-remaining']
  const limit = headers['x-ratelimit-limit']
  const resetAt = headers['x-ratelimit-reset']

  if (!remaining || !limit || !resetAt) {
    return null
  }

  return {
    remaining: parseInt(remaining, 10),
    limit: parseInt(limit, 10),
    resetAt: parseInt(resetAt, 10),
    lastUpdated: Date.now()
  }
}

export const RateLimitTrackerLive: Layer.Layer<RateLimitTracker> = Layer.effect(
  RateLimitTracker,
  Effect.gen(function* () {
    const restRef = yield* Ref.make<RateLimitState | null>(null)
    const graphqlRef = yield* Ref.make<RateLimitState | null>(null)

    const refFor = (kind: RequestKind) =>
      kind === 'graphql' ? graphqlRef : restRef

    const snapshot = (kind: RequestKind) => Ref.get(refFor(kind))

    const shouldPause = (kind: RequestKind) =>
      Effect.map(snapshot(kind), (state) => {
        if (!state) {
          return false
        }

        if (state.remaining >= thresholdFor(state)) {
          return false
        }

        const now = Math.floor(Date.now() / 1000)

        return state.resetAt > now
      })

    return {
      reset: Effect.all([
        Ref.set(graphqlRef, null),
        Ref.set(restRef, null)
      ]).pipe(Effect.asVoid),

      snapshot,

      updateFromHeaders: (kind, headers) =>
        Effect.suspend(() => {
          const parsed = parseHeaders(headers)

          if (!parsed) {
            return Effect.void
          }

          return Ref.set(refFor(kind), parsed)
        }),

      updateFromGraphQLRateLimit: (rateLimit) =>
        Ref.set(graphqlRef, {
          remaining: rateLimit.remaining,
          limit: rateLimit.limit,
          resetAt: Math.floor(new Date(rateLimit.resetAt).getTime() / 1000),
          lastUpdated: Date.now()
        }),

      shouldPause,

      lowBudgetResumeAt: (kind) =>
        Effect.gen(function* () {
          if (!(yield* shouldPause(kind))) {
            return null
          }

          const state = yield* snapshot(kind)

          return state
            ? (state.resetAt + resetSafetyBufferSeconds) * 1000
            : null
        })
    }
  })
)
