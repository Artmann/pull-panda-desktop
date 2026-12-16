import { Clock, Context, Effect, Layer, Ref } from 'effect'

import type { RequestKind } from '../errors'

const defaultMaxConcurrent = 30
const defaultRestPointsPerMinute = 700
const defaultGraphqlPointsPerMinute = 1500
const pauseJitterMs = 5000
const windowMs = 60_000

// `background` is sync traffic. `user` is a request a person is waiting on
// (e.g. resolving a review thread): it skips the shared pause and the local
// budget so it is never stuck behind a rate-limit wait.
export type RequestPriority = 'background' | 'user'

interface PointEntry {
  timestamp: number
  cost: number
}

function trimWindow(window: PointEntry[]): PointEntry[] {
  const cutoff = Date.now() - windowMs

  return window.filter((entry) => entry.timestamp >= cutoff)
}

function windowCost(window: PointEntry[]): number {
  return window.reduce((sum, entry) => sum + entry.cost, 0)
}

export class RequestBroker extends Context.Tag('sync/RequestBroker')<
  RequestBroker,
  {
    // Epoch milliseconds background requests are paused until, or null when
    // they aren't paused.
    readonly pausedUntil: Effect.Effect<number | null>
    // Pauses all background requests until the given epoch milliseconds. A
    // later pause extends an earlier one; an earlier one never shortens it.
    readonly pauseUntil: (untilMs: number) => Effect.Effect<void>
    readonly recordCost: (
      kind: RequestKind,
      cost: number
    ) => Effect.Effect<void>
    // Forgets the pause and the per-minute spend. Called when the account
    // changes, since both belonged to the previous account's token.
    readonly reset: Effect.Effect<void>
    // Runs the effect while holding one of the concurrent request slots.
    // Waiting for a pause or for the per-minute budget happens before the
    // slot is taken, so a waiting request never blocks other requests.
    readonly withSlot: <A, E, R>(
      kind: RequestKind,
      effect: Effect.Effect<A, E, R>,
      priority?: RequestPriority
    ) => Effect.Effect<A, E, R>
  }
>() {}

export const makeRequestBrokerLayer = (
  maxConcurrent: number
): Layer.Layer<RequestBroker> =>
  Layer.effect(
    RequestBroker,
    Effect.gen(function* () {
      const semaphore = yield* Effect.makeSemaphore(maxConcurrent)
      const restWindow = yield* Ref.make<PointEntry[]>([])
      const graphqlWindow = yield* Ref.make<PointEntry[]>([])
      const pausedUntilRef = yield* Ref.make(0)

      const windowRef = (kind: RequestKind) =>
        kind === 'graphql' ? graphqlWindow : restWindow

      const budgetFor = (kind: RequestKind) =>
        kind === 'graphql'
          ? defaultGraphqlPointsPerMinute
          : defaultRestPointsPerMinute

      // Every waiting request wakes at a slightly different time, so they
      // don't all hit GitHub at the moment the pause ends.
      const waitForPause: Effect.Effect<void> = Effect.gen(function* () {
        while (true) {
          const until = yield* Ref.get(pausedUntilRef)
          const now = yield* Clock.currentTimeMillis

          if (until <= now) {
            return
          }

          yield* Effect.sleep(
            until - now + Math.round(Math.random() * pauseJitterMs)
          )
        }
      })

      const waitForWindow = (kind: RequestKind): Effect.Effect<void> =>
        Effect.gen(function* () {
          const ref = windowRef(kind)
          const budget = budgetFor(kind)

          while (true) {
            const trimmed = yield* Ref.modify(ref, (entries) => {
              const next = trimWindow(entries)

              return [next, next]
            })

            if (windowCost(trimmed) < budget) {
              return
            }

            const oldest = trimmed[0]
            const waitMs = Math.max(
              50,
              oldest.timestamp + windowMs - Date.now()
            )

            yield* Effect.sleep(waitMs)
          }
        })

      return {
        pausedUntil: Effect.gen(function* () {
          const until = yield* Ref.get(pausedUntilRef)
          const now = yield* Clock.currentTimeMillis

          return until > now ? until : null
        }),

        pauseUntil: (untilMs) =>
          Ref.update(pausedUntilRef, (current) => Math.max(current, untilMs)),

        recordCost: (kind, cost) =>
          cost <= 0
            ? Effect.void
            : Ref.update(windowRef(kind), (entries) =>
                trimWindow([...entries, { timestamp: Date.now(), cost }])
              ),

        reset: Effect.all([
          Ref.set(graphqlWindow, []),
          Ref.set(pausedUntilRef, 0),
          Ref.set(restWindow, [])
        ]).pipe(Effect.asVoid),

        withSlot: (kind, effect, priority = 'background') => {
          const withPermit = semaphore.withPermits(1)(effect)

          if (priority === 'user') {
            return withPermit
          }

          return waitForPause.pipe(
            Effect.zipRight(waitForWindow(kind)),
            Effect.zipRight(withPermit)
          )
        }
      }
    })
  )

export const RequestBrokerLive: Layer.Layer<RequestBroker> =
  makeRequestBrokerLayer(defaultMaxConcurrent)
