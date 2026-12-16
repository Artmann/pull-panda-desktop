import { Effect, Fiber, Ref, TestClock, TestContext } from 'effect'
import { describe, expect, it } from 'vitest'

import {
  makeRequestBrokerLayer,
  RequestBroker,
  RequestBrokerLive
} from './request-broker'

const runWithLayer = <A>(effect: Effect.Effect<A, never, RequestBroker>) =>
  Effect.runPromise(Effect.provide(effect, RequestBrokerLive))

describe('RequestBroker', () => {
  it('runs an effect under withSlot and returns its value', async () => {
    const program = Effect.gen(function* () {
      const broker = yield* RequestBroker

      return yield* broker.withSlot('rest', Effect.succeed(42))
    })

    const result = await runWithLayer(program)

    expect(result).toEqual(42)
  })

  it('propagates effect errors through withSlot', async () => {
    const program = Effect.gen(function* () {
      const broker = yield* RequestBroker

      return yield* broker.withSlot('rest', Effect.fail('boom'))
    })

    const result = await Effect.runPromise(
      Effect.provide(Effect.either(program), RequestBrokerLive)
    )

    expect(result._tag).toEqual('Left')
    expect(result._tag === 'Left' ? result.left : null).toEqual('boom')
  })

  it('recordCost is a no-op for zero or negative costs', async () => {
    const program = Effect.gen(function* () {
      const broker = yield* RequestBroker

      yield* broker.recordCost('rest', 0)
      yield* broker.recordCost('graphql', -10)

      return yield* broker.withSlot('rest', Effect.succeed('ok'))
    })

    const result = await runWithLayer(program)

    expect(result).toEqual('ok')
  })

  it('admits concurrent effects within the permit cap', async () => {
    const program = Effect.gen(function* () {
      const broker = yield* RequestBroker
      const counter = yield* Ref.make(0)

      const task = broker.withSlot(
        'rest',
        Effect.gen(function* () {
          yield* Ref.update(counter, (n) => n + 1)

          return yield* Ref.get(counter)
        })
      )

      const fibers = yield* Effect.forEach(
        Array.from({ length: 5 }),
        () => Effect.fork(task),
        { concurrency: 'unbounded' }
      )

      yield* Effect.forEach(fibers, Fiber.join, { discard: true })

      return yield* Ref.get(counter)
    })

    const result = await runWithLayer(program)

    expect(result).toEqual(5)
  })

  it('tracks rest and graphql cost windows independently', async () => {
    const program = Effect.gen(function* () {
      const broker = yield* RequestBroker

      yield* broker.recordCost('rest', 100)
      yield* broker.recordCost('graphql', 200)

      const rest = yield* broker.withSlot('rest', Effect.succeed('rest-ok'))
      const graphql = yield* broker.withSlot(
        'graphql',
        Effect.succeed('graphql-ok')
      )

      return { rest, graphql }
    })

    const result = await runWithLayer(program)

    expect(result).toEqual({ rest: 'rest-ok', graphql: 'graphql-ok' })
  })

  it('holds background requests while paused without taking a slot', async () => {
    const program = Effect.gen(function* () {
      const broker = yield* RequestBroker
      const finished = yield* Ref.make<string[]>([])

      const record = (name: string) =>
        Ref.update(finished, (names) => [...names, name])

      yield* broker.pauseUntil(60_000)

      const background = yield* Effect.fork(
        broker.withSlot('graphql', record('background'))
      )

      yield* TestClock.adjust('1 second')

      // The only slot is free, so a user request runs while the background
      // request is still waiting for the pause to end.
      yield* broker.withSlot('graphql', record('user'), 'user')

      const whilePaused = yield* Ref.get(finished)

      yield* TestClock.adjust('2 minutes')
      yield* Fiber.join(background)

      return {
        afterPause: yield* Ref.get(finished),
        pausedUntil: yield* broker.pausedUntil,
        whilePaused
      }
    })

    const result = await Effect.runPromise(
      program.pipe(
        Effect.provide(makeRequestBrokerLayer(1)),
        Effect.provide(TestContext.TestContext)
      )
    )

    expect(result).toEqual({
      afterPause: ['user', 'background'],
      pausedUntil: null,
      whilePaused: ['user']
    })
  })

  it('never shortens a pause', async () => {
    const program = Effect.gen(function* () {
      const broker = yield* RequestBroker

      yield* broker.pauseUntil(60_000)
      yield* broker.pauseUntil(30_000)

      return yield* broker.pausedUntil
    })

    const result = await Effect.runPromise(
      program.pipe(
        Effect.provide(RequestBrokerLive),
        Effect.provide(TestContext.TestContext)
      )
    )

    expect(result).toEqual(60_000)
  })

  it('forgets the pause on reset so the next account is not held back', async () => {
    const program = Effect.gen(function* () {
      const broker = yield* RequestBroker

      yield* broker.pauseUntil(60_000)
      yield* broker.reset

      const pausedUntil = yield* broker.pausedUntil
      const value = yield* broker.withSlot('rest', Effect.succeed('sent'))

      return { pausedUntil, value }
    })

    const result = await Effect.runPromise(
      program.pipe(
        Effect.provide(RequestBrokerLive),
        Effect.provide(TestContext.TestContext)
      )
    )

    expect(result).toEqual({ pausedUntil: null, value: 'sent' })
  })
})
