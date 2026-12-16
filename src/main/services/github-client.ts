import { graphql } from '@octokit/graphql'
import { Octokit } from '@octokit/rest'
import { Effect, Layer } from 'effect'

import type { RequestKind } from '../../sync/errors'
import { RateLimitTracker } from '../../sync/services/rate-limit-tracker'
import { RequestBroker } from '../../sync/services/request-broker'

type ResponseObserver = (response: Response) => void

// The one Octokit for the signed-in account, shared by sync and by the
// requests a person makes from the UI. Recreated when the token changes.
let current: { client: Octokit; token: string } | null = null

// Set by GitHubClientLive once the sync runtime exists, so every response
// updates the same rate-limit budget the background sync reads.
let observer: ResponseObserver | null = null

const observedFetch: typeof fetch = (input, init) =>
  fetch(input, init).then((response) => {
    observer?.(response)

    return response
  })

// GitHub names the budget a response was charged to. Search and other
// budgets aren't tracked.
function requestKindOf(headers: Record<string, string>): RequestKind | null {
  switch (headers['x-ratelimit-resource']) {
    case 'core':
      return 'rest'
    case 'graphql':
      return 'graphql'
    default:
      return null
  }
}

function recordResponse(
  response: Response,
  services: {
    broker: RequestBroker['Type']
    tracker: RateLimitTracker['Type']
  }
): Effect.Effect<void> {
  const headers = Object.fromEntries(response.headers.entries())
  const kind = requestKindOf(headers)

  // GitHub does not charge for a 304.
  if (!kind || response.status === 304) {
    return Effect.void
  }

  // A GraphQL request's cost is in its body, so only REST requests are
  // counted against the per-minute budget here.
  return Effect.all([
    kind === 'rest' ? services.broker.recordCost('rest', 1) : Effect.void,
    services.tracker.updateFromHeaders(kind, headers)
  ]).pipe(Effect.asVoid)
}

// A GraphQL client for the token whose responses feed the same budget as
// octokitFor's.
export function graphqlFor(token: string): typeof graphql {
  return graphql.defaults({
    headers: { authorization: `token ${token}` },
    request: { fetch: observedFetch }
  })
}

export function octokitFor(token: string): Octokit {
  if (current?.token === token) {
    return current.client
  }

  const client = new Octokit({ auth: token, request: { fetch: observedFetch } })
  current = { client, token }

  return client
}

// Feeds the rate-limit headers of every GitHub response into the tracker and
// the request broker while the runtime is alive.
export const GitHubClientLive: Layer.Layer<
  never,
  never,
  RateLimitTracker | RequestBroker
> = Layer.scopedDiscard(
  Effect.gen(function* () {
    const broker = yield* RequestBroker
    const tracker = yield* RateLimitTracker

    const ownObserver: ResponseObserver = (response) => {
      Effect.runSync(recordResponse(response, { broker, tracker }))
    }

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        observer = ownObserver
      }),
      () =>
        Effect.sync(() => {
          if (observer === ownObserver) {
            observer = null
          }
        })
    )
  })
)
