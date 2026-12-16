import { RequestError } from '@octokit/request-error'
import { Context, Effect, Layer, Option, ParseResult, Schema } from 'effect'

import {
  ForbiddenError,
  HttpError,
  NetworkError,
  NotFoundError,
  PermissionError,
  PrimaryRateLimitError,
  SchemaDecodeError,
  SecondaryRateLimitError,
  UnauthenticatedError,
  type GitHubTransportError
} from '../errors'
import { octokitFor } from '../../main/services/github-client'
import { reportSessionExpired } from '../../main/session-expiry'
import type { ETagEntry, ETagKey } from '../schemas/domain'
import { EtagStore } from './etag-store'
import { parseResetSeconds, parseRetryAfterMs } from './rate-limit-headers'
import { RateLimitTracker } from './rate-limit-tracker'
import { brokeredRequest } from './brokered-request'
import { RequestBroker } from './request-broker'
import { TokenProvider } from './token-provider'

function isPermissionMessage(messageLower: string): boolean {
  return (
    messageLower.includes('resource not accessible by integration') ||
    messageLower.includes('resource not accessible')
  )
}

function primaryRateLimitError(
  headers: Record<string, string>
): PrimaryRateLimitError {
  return new PrimaryRateLimitError({
    kind: 'rest',
    resetAt: parseResetSeconds(headers['x-ratelimit-reset'])
  })
}

function secondaryRateLimitError(
  headers: Record<string, string>
): SecondaryRateLimitError {
  return new SecondaryRateLimitError({
    kind: 'rest',
    retryAfterMs: parseRetryAfterMs(headers['retry-after'])
  })
}

function classifyRateLimitError(
  status: number,
  messageLower: string,
  headers: Record<string, string>
): GitHubTransportError | null {
  // Order matters: 'rate limit' is a substring of 'secondary rate limit',
  // so the secondary-specific branch must be checked first. Otherwise a
  // secondary-rate-limit 403 carrying a retry-after header would be
  // misclassified as primary and the retry would wait until the primary
  // window resets (potentially hours) instead of the secondary's retry-after.
  if (
    status === 403 &&
    (messageLower.includes('secondary rate limit') ||
      headers['retry-after'] !== undefined)
  ) {
    return secondaryRateLimitError(headers)
  }

  if (
    status === 403 &&
    (messageLower.includes('rate limit') ||
      headers['x-ratelimit-remaining'] === '0')
  ) {
    return primaryRateLimitError(headers)
  }

  if (status === 429) {
    return secondaryRateLimitError(headers)
  }

  return null
}

function classifyRequestError(
  error: RequestError,
  route: string
): GitHubTransportError {
  const headers = (error.response?.headers ?? {}) as Record<string, string>
  const messageLower = error.message?.toLowerCase() ?? ''
  const rateLimitError = classifyRateLimitError(
    error.status,
    messageLower,
    headers
  )

  if (rateLimitError) {
    return rateLimitError
  }

  if (error.status === 401) {
    return new UnauthenticatedError({ message: error.message })
  }

  if (error.status === 404) {
    return new NotFoundError({ route, resourceId: null })
  }

  if (isPermissionMessage(messageLower)) {
    return new PermissionError({ route, message: error.message })
  }

  if (error.status === 403) {
    return new ForbiddenError({ route, message: error.message })
  }

  return new HttpError({
    route,
    status: error.status,
    message: error.message
  })
}

export function classifyRestError(
  error: unknown,
  route: string
): GitHubTransportError {
  if (error instanceof RequestError) {
    return classifyRequestError(error, route)
  }

  return new NetworkError({ route, cause: error })
}

export interface ResponseEtag {
  etag: string
  lastModified?: string
}

interface RestRequestOptions {
  etagKey?: ETagKey
  // When set, the response ETag is handed to the caller instead of being
  // saved, so the caller can save it once the data is written.
  onEtag?: (etag: ResponseEtag) => void
}

type EtagStoreService = Context.Tag.Service<EtagStore>

// Builds the conditional-request headers for a cached ETag entry. Returns an
// empty record when nothing is cached so the request goes out unconditionally.
function buildConditionalHeaders(
  cachedEtag: Option.Option<ETagEntry>
): Record<string, string> {
  if (Option.isNone(cachedEtag)) {
    return {}
  }

  const headers: Record<string, string> = {
    'If-None-Match': cachedEtag.value.etag
  }

  if (cachedEtag.value.lastModified) {
    headers['If-Modified-Since'] = cachedEtag.value.lastModified
  }

  return headers
}

function loadCachedEtag(
  etagStore: EtagStoreService,
  etagKey: ETagKey | undefined
): Effect.Effect<Option.Option<ETagEntry>> {
  if (!etagKey) {
    return Effect.succeed(Option.none<ETagEntry>())
  }

  return etagStore
    .get(etagKey)
    .pipe(Effect.catchAll(() => Effect.succeed(Option.none<ETagEntry>())))
}

function persistEtag(
  etagStore: EtagStoreService,
  options: RestRequestOptions | undefined,
  responseHeaders: Record<string, string>
): Effect.Effect<void> {
  const etagKey = options?.etagKey
  const etagHeader = responseHeaders['etag']
  const lastModified = responseHeaders['last-modified']

  if (!etagKey || !etagHeader) {
    return Effect.void
  }

  const onEtag = options?.onEtag

  if (onEtag) {
    return Effect.sync(() => onEtag({ etag: etagHeader, lastModified }))
  }

  return Effect.ignore(etagStore.set(etagKey, etagHeader, lastModified))
}

export class GitHubRest extends Context.Tag('sync/GitHubRest')<
  GitHubRest,
  {
    readonly request: <A, I>(
      route: string,
      params: Record<string, unknown>,
      schema: Schema.Schema<A, I>,
      options?: RestRequestOptions
    ) => Effect.Effect<Option.Option<A>, GitHubTransportError>
  }
>() {}

export const GitHubRestLive: Layer.Layer<
  GitHubRest,
  never,
  TokenProvider | RateLimitTracker | RequestBroker | EtagStore
> = Layer.effect(
  GitHubRest,
  Effect.gen(function* () {
    const tokenProvider = yield* TokenProvider
    const tracker = yield* RateLimitTracker
    const broker = yield* RequestBroker
    const etagStore = yield* EtagStore

    return {
      request: <A, I>(
        route: string,
        params: Record<string, unknown>,
        schema: Schema.Schema<A, I>,
        options?: RestRequestOptions
      ) => {
        const decodeBody = Schema.decodeUnknown(schema)

        const performRequest: Effect.Effect<
          Option.Option<A>,
          GitHubTransportError
        > = Effect.gen(function* () {
          const token = yield* tokenProvider.getToken

          const cachedEtag = yield* loadCachedEtag(etagStore, options?.etagKey)
          const headers = buildConditionalHeaders(cachedEtag)

          const client = octokitFor(token)

          const response = yield* Effect.tryPromise({
            try: () => client.request(route, { ...params, headers }),
            catch: (cause) => {
              if (cause instanceof RequestError && cause.status === 304) {
                return null as unknown as GitHubTransportError
              }

              return classifyRestError(cause, route)
            }
          }).pipe(
            Effect.catchAll((error) => {
              if (error === null) {
                return Effect.succeed(null)
              }

              return Effect.fail(error)
            })
          )

          // The shared client already counted the response against the
          // budget (GitHubClientLive); a 304 is free.
          if (response === null) {
            return Option.none<A>()
          }

          const responseHeaders = response.headers as Record<string, string>

          const decoded = yield* Effect.mapError(
            decodeBody(response.data),
            (issue: ParseResult.ParseError) =>
              new SchemaDecodeError({ route, issue: issue.issue })
          )

          // Persist ETag only after a successful decode — otherwise a failure
          // here can cause the next run to get a 304 for data we never stored.
          yield* persistEtag(etagStore, options, responseHeaders)

          return Option.some(decoded)
        })

        return brokeredRequest(performRequest, {
          broker,
          kind: 'rest',
          priority: 'background',
          tracker
        }).pipe(
          Effect.tapErrorTag('UnauthenticatedError', () =>
            Effect.sync(reportSessionExpired)
          ),
          Effect.withSpan(`github.rest ${route}`, {
            kind: 'client',
            attributes: { 'github.api': 'rest', 'http.route': route }
          })
        )
      }
    }
  })
)
