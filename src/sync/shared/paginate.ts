import { Effect, Option, type Schema } from 'effect'

import { type GitHubTransportError } from '../errors'
import type { ETagKey } from '../schemas/domain'
import { EtagStore } from '../services/etag-store'
import { GitHubRest, type ResponseEtag } from '../services/github-rest'

const defaultPerPage = 100

interface PaginateOptions {
  etagKey?: ETagKey
  perPage?: number
}

export interface PaginatedResult<Item> {
  // Saves the ETag of this result. Call it only after the items are written
  // to the database: once saved, the next sync can get a 304 and skip them.
  readonly commitEtag: Effect.Effect<void, never, EtagStore>
  readonly items: ReadonlyArray<Item>
}

// A 304 on page 1 says nothing about later pages, so an ETag is only kept for
// results that fit on a single page. For longer results the stored ETag is
// dropped, and the next sync fetches every page again.
const makeCommitEtag = (
  etagKey: ETagKey | undefined,
  pageCount: number,
  responseEtag: ResponseEtag | null
): Effect.Effect<void, never, EtagStore> => {
  if (!etagKey) {
    return Effect.void
  }

  return Effect.flatMap(EtagStore, (etagStore) => {
    if (pageCount > 1 || !responseEtag) {
      return etagStore.remove(etagKey)
    }

    return etagStore.set(etagKey, responseEtag.etag, responseEtag.lastModified)
  }).pipe(Effect.ignore)
}

// Pages through a REST endpoint whose response is `Schema.Array(Item)` directly.
// Returns Option.none() only when page 1 is None (304 / permission denied), so
// the caller's existing short-circuit behaviour is preserved.
export const paginateRest = <Item, I>(
  route: string,
  params: Record<string, unknown>,
  itemsSchema: Schema.Schema<ReadonlyArray<Item>, I>,
  options?: PaginateOptions
): Effect.Effect<
  Option.Option<PaginatedResult<Item>>,
  GitHubTransportError,
  GitHubRest
> => paginateRestField(route, params, itemsSchema, (items) => items, options)

// Same as paginateRest but for endpoints whose response wraps the list (e.g.
// `{ total_count, check_runs: [...] }`). The extractor pulls the array out of
// each decoded page so we can keep accumulating across pages.
//
// The ETag is only sent with the first request — later pages must not 304. It
// is not saved until the caller runs `commitEtag`, so a failure on a later
// page or while writing the items never leaves an ETag for data we don't have.
export const paginateRestField = <Response, I, Item>(
  route: string,
  params: Record<string, unknown>,
  responseSchema: Schema.Schema<Response, I>,
  extractItems: (response: Response) => ReadonlyArray<Item>,
  options?: PaginateOptions
): Effect.Effect<
  Option.Option<PaginatedResult<Item>>,
  GitHubTransportError,
  GitHubRest
> =>
  Effect.gen(function* () {
    const rest = yield* GitHubRest
    const perPage = options?.perPage ?? defaultPerPage
    const etagKey = options?.etagKey
    let responseEtag: ResponseEtag | null = null

    const fetchPage = (
      page: number,
      requestOptions?: Parameters<typeof rest.request>[3]
    ) =>
      rest
        .request(
          route,
          { ...params, per_page: perPage, page },
          responseSchema,
          requestOptions
        )
        .pipe(Effect.map(Option.map(extractItems)))

    const firstPage = yield* fetchPage(
      1,
      etagKey && {
        etagKey,
        onEtag: (etag) => {
          responseEtag = etag
        }
      }
    )

    if (Option.isNone(firstPage)) {
      return Option.none<PaginatedResult<Item>>()
    }

    const collected = [...firstPage.value]
    let pageCount = 1
    let pageItems = firstPage.value

    while (pageItems.length >= perPage) {
      pageCount += 1

      const nextPage = yield* fetchPage(pageCount)

      pageItems = Option.getOrElse(nextPage, (): ReadonlyArray<Item> => [])
      collected.push(...pageItems)
    }

    return Option.some({
      commitEtag: makeCommitEtag(etagKey, pageCount, responseEtag),
      items: collected
    })
  })
