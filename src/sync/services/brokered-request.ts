import { Context, Effect } from 'effect'

import type { GitHubTransportError, RequestKind } from '../errors'
import { retryTransport } from '../retry'
import { RateLimitTracker } from './rate-limit-tracker'
import { RequestBroker, type RequestPriority } from './request-broker'

interface BrokeredRequestOptions {
  readonly broker: Context.Tag.Service<RequestBroker>
  readonly kind: RequestKind
  readonly priority: RequestPriority
  readonly tracker: Context.Tag.Service<RateLimitTracker>
}

// Runs one GitHub request through the broker with retries.
//
// Background requests first check the remaining quota: when it is running
// low they pause the broker until it resets, so every background request
// waits once (without holding a slot) instead of each discovering the limit.
// A rate-limit error pauses the broker the same way.
//
// User requests skip the low-quota pause and fail straight away on a rate
// limit, so a person is never left waiting for a reset.
export function brokeredRequest<A>(
  request: Effect.Effect<A, GitHubTransportError>,
  options: BrokeredRequestOptions
): Effect.Effect<A, GitHubTransportError> {
  const { broker, kind, priority, tracker } = options

  const pauseIfLowBudget = Effect.flatMap(
    tracker.lowBudgetResumeAt(kind),
    (resumeAt) =>
      resumeAt === null ? Effect.void : broker.pauseUntil(resumeAt)
  )

  const slotted = broker.withSlot(kind, request, priority)

  return retryTransport(
    priority === 'user' ? slotted : Effect.zipRight(pauseIfLowBudget, slotted),
    {
      onRateLimited: broker.pauseUntil,
      retryRateLimits: priority === 'background'
    }
  )
}
