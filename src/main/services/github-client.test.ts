import { Effect, Layer, ManagedRuntime } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { RequestKind } from '../../sync/errors'
import {
  RateLimitTracker,
  RateLimitTrackerLive
} from '../../sync/services/rate-limit-tracker'
import { RequestBroker } from '../../sync/services/request-broker'
import { GitHubClientLive, graphqlFor, octokitFor } from './github-client'

const now = new Date('2026-01-01T00:00:00Z')

const rateLimitHeaders = (resource: string) => ({
  'content-type': 'application/json',
  'x-ratelimit-limit': '5000',
  'x-ratelimit-remaining': '4321',
  'x-ratelimit-reset': '1767229200',
  'x-ratelimit-resource': resource
})

const makeRuntime = (costs: [RequestKind, number][]) => {
  const broker = Layer.succeed(RequestBroker, {
    pausedUntil: Effect.succeed(null),
    pauseUntil: () => Effect.void,
    recordCost: (kind, cost) =>
      Effect.sync(() => {
        costs.push([kind, cost])
      }),
    reset: Effect.void,
    withSlot: (_kind, effect) => effect
  })

  const services = Layer.merge(broker, RateLimitTrackerLive)

  return ManagedRuntime.make(
    Layer.merge(services, GitHubClientLive.pipe(Layer.provide(services)))
  )
}

const snapshots = (runtime: ReturnType<typeof makeRuntime>) =>
  runtime.runPromise(
    Effect.flatMap(RateLimitTracker, (tracker) =>
      Effect.all({
        graphql: tracker.snapshot('graphql'),
        rest: tracker.snapshot('rest')
      })
    )
  )

const budget = {
  lastUpdated: now.getTime(),
  limit: 5000,
  remaining: 4321,
  resetAt: 1767229200
}

describe('octokitFor', () => {
  it('reuses the client for the same token and replaces it for a new one', () => {
    const first = octokitFor('token-a')
    const again = octokitFor('token-a')
    const other = octokitFor('token-b')

    expect({ again: again === first, other: other === first }).toEqual({
      again: true,
      other: false
    })
  })
})

describe('GitHubClientLive', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('records the budget and cost of a REST response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ login: 'octocat' }), {
            headers: rateLimitHeaders('core'),
            status: 200
          })
      )
    )

    const costs: [RequestKind, number][] = []
    const runtime = makeRuntime(costs)

    await runtime.runPromise(Effect.void)
    await octokitFor('token').request('GET /user')

    expect({ costs, snapshots: await snapshots(runtime) }).toEqual({
      costs: [['rest', 1]],
      snapshots: { graphql: null, rest: budget }
    })

    await runtime.dispose()
  })

  it('records the GraphQL budget without counting a REST cost', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: { viewer: { id: '1' } } }), {
            headers: rateLimitHeaders('graphql'),
            status: 200
          })
      )
    )

    const costs: [RequestKind, number][] = []
    const runtime = makeRuntime(costs)

    await runtime.runPromise(Effect.void)
    await graphqlFor('token')('query { viewer { id } }')

    expect({ costs, snapshots: await snapshots(runtime) }).toEqual({
      costs: [],
      snapshots: { graphql: budget, rest: null }
    })

    await runtime.dispose()
  })

  it('ignores a 304 and stops recording once the runtime is gone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(null, { headers: rateLimitHeaders('core'), status: 304 })
      )
    )

    const costs: [RequestKind, number][] = []
    const runtime = makeRuntime(costs)

    await runtime.runPromise(Effect.void)
    await octokitFor('token')
      .request('GET /user')
      .catch((): null => null)

    const afterNotModified = await snapshots(runtime)

    await runtime.dispose()

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('{}', { headers: rateLimitHeaders('core'), status: 200 })
      )
    )

    await octokitFor('token').request('GET /user')

    expect({ afterNotModified, costs }).toEqual({
      afterNotModified: { graphql: null, rest: null },
      costs: []
    })
  })
})
