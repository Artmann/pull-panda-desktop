import { graphql, GraphqlResponseError } from '@octokit/graphql'
import { Context, Effect, Layer, ParseResult, Schema } from 'effect'

import {
  GraphQLError,
  HttpError,
  NetworkError,
  PrimaryRateLimitError,
  SchemaDecodeError,
  SecondaryRateLimitError,
  UnauthenticatedError,
  type GitHubTransportError,
  type GraphQLErrorEntry
} from '../errors'
import { reportSessionExpired } from '../../main/session-expiry'
import { RateLimitSchema } from '../schemas/github-graphql'
import { parseResetSeconds, parseRetryAfterMs } from './rate-limit-headers'
import { RateLimitTracker } from './rate-limit-tracker'
import { brokeredRequest } from './brokered-request'
import { RequestBroker, type RequestPriority } from './request-broker'
import { TokenProvider } from './token-provider'

type GraphQLApi = typeof graphql

const cachedClients = new Map<string, GraphQLApi>()

function getClient(token: string): GraphQLApi {
  const cached = cachedClients.get(token)

  if (cached) {
    return cached
  }

  const client = graphql.defaults({
    headers: { authorization: `token ${token}` }
  })

  cachedClients.set(token, client)

  return client
}

function messageOf(error: unknown): string | undefined {
  return (error as { message?: string } | null)?.message
}

function responseHeadersOf(error: unknown): Record<string, string> {
  return (
    (error as { response?: { headers?: Record<string, string> } } | null)
      ?.response?.headers ?? {}
  )
}

function statusOf(error: unknown): number | undefined {
  return (error as { status?: number } | null)?.status
}

function errorEntryOf(entry: {
  message: string
  path?: ReadonlyArray<number | string>
  type?: string
}): GraphQLErrorEntry {
  return {
    message: entry.message,
    ...(entry.path ? { path: entry.path } : {}),
    ...(entry.type ? { type: entry.type } : {})
  }
}

function isSecondaryRateLimitMessage(messageLower: string): boolean {
  return (
    messageLower.includes('secondary rate limit') ||
    messageLower.includes('abuse detection')
  )
}

// GitHub reports secondary rate limits as a 403 (with a "secondary rate limit"
// message and usually a retry-after header) or a 429, and an exhausted primary
// limit as a 403 with `x-ratelimit-remaining: 0`.
function classifyRateLimitStatus(
  error: unknown,
  status: number | undefined
): GitHubTransportError | null {
  if (status !== 403 && status !== 429) {
    return null
  }

  const headers = responseHeadersOf(error)
  const messageLower = messageOf(error)?.toLowerCase() ?? ''

  if (
    status === 429 ||
    isSecondaryRateLimitMessage(messageLower) ||
    headers['retry-after'] !== undefined
  ) {
    return new SecondaryRateLimitError({
      kind: 'graphql',
      retryAfterMs: parseRetryAfterMs(headers['retry-after'])
    })
  }

  if (
    headers['x-ratelimit-remaining'] === '0' ||
    messageLower.includes('rate limit')
  ) {
    return new PrimaryRateLimitError({
      kind: 'graphql',
      resetAt: parseResetSeconds(headers['x-ratelimit-reset'])
    })
  }

  return null
}

function classifyGraphQLResponseError(
  error: GraphqlResponseError<unknown>,
  query: string
): GitHubTransportError {
  const headers = error.headers ?? {}
  const messageLower = error.message?.toLowerCase() ?? ''

  // 'rate limit' is a substring of 'secondary rate limit', so the secondary
  // check has to come first.
  if (isSecondaryRateLimitMessage(messageLower)) {
    return new SecondaryRateLimitError({
      kind: 'graphql',
      retryAfterMs: parseRetryAfterMs(headers['retry-after'])
    })
  }

  if (messageLower.includes('rate limit')) {
    return new PrimaryRateLimitError({
      kind: 'graphql',
      resetAt: parseResetSeconds(headers['x-ratelimit-reset'])
    })
  }

  if (error.errors && error.errors.length > 0) {
    return new GraphQLError({
      query,
      errors: error.errors.map(errorEntryOf),
      data: error.data
    })
  }

  return new HttpError({
    route: 'graphql',
    status: 0,
    message: error.message ?? 'GraphQL error'
  })
}

export function classifyGraphQLError(
  error: unknown,
  query: string
): GitHubTransportError {
  if (error instanceof GraphqlResponseError) {
    return classifyGraphQLResponseError(error, query)
  }

  const status = statusOf(error)

  if (status === 401) {
    return new UnauthenticatedError({
      message: messageOf(error) ?? 'Bad credentials'
    })
  }

  const rateLimitError = classifyRateLimitStatus(error, status)

  if (rateLimitError) {
    return rateLimitError
  }

  if (typeof status === 'number') {
    return new HttpError({
      route: 'graphql',
      status,
      message: messageOf(error) ?? 'HTTP error'
    })
  }

  return new NetworkError({ route: 'graphql', cause: error })
}

interface GraphQLQueryOptions {
  readonly priority?: RequestPriority
}

export class GitHubGraphQL extends Context.Tag('sync/GitHubGraphQL')<
  GitHubGraphQL,
  {
    readonly query: <A, I>(
      query: string,
      variables: Record<string, unknown>,
      schema: Schema.Schema<A, I>,
      options?: GraphQLQueryOptions
    ) => Effect.Effect<A, GitHubTransportError>
  }
>() {}

interface ResponseWithRateLimit {
  rateLimit?: {
    limit: number
    remaining: number
    resetAt: string
    cost?: number
  }
}

export const GitHubGraphQLLive: Layer.Layer<
  GitHubGraphQL,
  never,
  TokenProvider | RateLimitTracker | RequestBroker
> = Layer.effect(
  GitHubGraphQL,
  Effect.gen(function* () {
    const tokenProvider = yield* TokenProvider
    const tracker = yield* RateLimitTracker
    const broker = yield* RequestBroker
    const decodeRateLimit = Schema.decodeUnknown(RateLimitSchema)

    return {
      query: <A, I>(
        queryText: string,
        variables: Record<string, unknown>,
        schema: Schema.Schema<A, I>,
        options?: GraphQLQueryOptions
      ) => {
        const decodeBody = Schema.decodeUnknown(schema)

        const performRequest = Effect.gen(function* () {
          const token = yield* tokenProvider.getToken

          const client = getClient(token)

          const raw = yield* Effect.tryPromise({
            try: () => client<ResponseWithRateLimit>(queryText, variables),
            catch: (cause) => classifyGraphQLError(cause, queryText)
          })

          if (raw.rateLimit) {
            const rateLimit = yield* Effect.mapError(
              decodeRateLimit(raw.rateLimit),
              (issue: ParseResult.ParseError) =>
                new SchemaDecodeError({
                  route: 'graphql:rateLimit',
                  issue: issue.issue
                })
            )

            yield* tracker.updateFromGraphQLRateLimit(rateLimit)
            yield* broker.recordCost('graphql', rateLimit.cost ?? 1)
          } else {
            yield* broker.recordCost('graphql', 1)
          }

          return yield* Effect.mapError(
            decodeBody(raw),
            (issue: ParseResult.ParseError) =>
              new SchemaDecodeError({
                route: 'graphql',
                issue: issue.issue
              })
          )
        })

        const operationName =
          /(?:query|mutation)\s+(\w+)/.exec(queryText)?.[1] ?? 'anonymous'

        return brokeredRequest(performRequest, {
          broker,
          kind: 'graphql',
          priority: options?.priority ?? 'background',
          tracker
        }).pipe(
          Effect.tapErrorTag('UnauthenticatedError', () =>
            Effect.sync(reportSessionExpired)
          ),
          Effect.withSpan(`github.graphql ${operationName}`, {
            kind: 'client',
            attributes: {
              'github.api': 'graphql',
              'graphql.operation': operationName
            }
          })
        )
      }
    }
  })
)
