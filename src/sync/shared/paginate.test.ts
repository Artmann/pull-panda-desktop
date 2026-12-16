import { Effect, Either, Layer, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { NetworkError } from '../errors'
import type { ETagKey } from '../schemas/domain'
import { EtagStore } from '../services/etag-store'
import { GitHubRest, type ResponseEtag } from '../services/github-rest'
import { paginateRest } from './paginate'

interface EtagCall {
  etag?: string
  key: ETagKey
  method: 'remove' | 'set'
}

interface RestCall {
  hasEtagKey: boolean
  page: unknown
}

type PageResult = ReadonlyArray<number> | 'fail'

const route = 'GET /repos/{owner}/{repo}/pulls/{pull_number}/commits'
const etagKey: ETagKey = { endpointType: 'commits', resourceId: 'PR_1' }

// Serves one page per entry, reporting the page-1 ETag the same way the real
// transport does when the caller passes `onEtag`.
const makeLayer = (pages: ReadonlyArray<PageResult>) => {
  const etagCalls: EtagCall[] = []
  const restCalls: RestCall[] = []

  const etagStore = Layer.succeed(EtagStore, {
    get: () => Effect.succeed(Option.none()),
    remove: (key) =>
      Effect.sync(() => {
        etagCalls.push({ key, method: 'remove' })
      }),
    set: (key, etag) =>
      Effect.sync(() => {
        etagCalls.push({ etag, key, method: 'set' })
      })
  })

  const rest = Layer.succeed(GitHubRest, {
    request: <A>(
      _route: string,
      params: Record<string, unknown>,
      _schema: unknown,
      options?: {
        etagKey?: ETagKey
        onEtag?: (etag: ResponseEtag) => void
      }
    ) =>
      Effect.gen(function* () {
        restCalls.push({
          hasEtagKey: options?.etagKey !== undefined,
          page: params.page
        })

        const page = pages[(params.page as number) - 1] ?? []

        if (page === 'fail') {
          return yield* Effect.fail(new NetworkError({ route, cause: null }))
        }

        options?.onEtag?.({ etag: `"page-${String(params.page)}"` })

        return Option.some(page as unknown as A)
      })
  })

  return { etagCalls, layer: Layer.merge(etagStore, rest), restCalls }
}

const paginate = paginateRest(route, {}, Schema.Array(Schema.Number), {
  etagKey,
  perPage: 2
})

describe('paginateRest', () => {
  it('saves the ETag of a single-page result only when the caller commits it', async () => {
    const { etagCalls, layer, restCalls } = makeLayer([[1]])

    const program = Effect.gen(function* () {
      const result = yield* paginate

      if (Option.isNone(result)) {
        return { committed: [], items: [], savedBeforeCommit: [] }
      }

      const savedBeforeCommit = [...etagCalls]

      yield* result.value.commitEtag

      return {
        committed: [...etagCalls],
        items: result.value.items,
        savedBeforeCommit
      }
    })

    const outcome = await Effect.runPromise(Effect.provide(program, layer))

    expect(outcome).toEqual({
      committed: [{ etag: '"page-1"', key: etagKey, method: 'set' }],
      items: [1],
      savedBeforeCommit: []
    })
    expect(restCalls).toEqual([{ hasEtagKey: true, page: 1 }])
  })

  it('does not save an ETag when a later page fails', async () => {
    const { etagCalls, layer } = makeLayer([[1, 2], 'fail'])

    const result = await Effect.runPromise(
      Effect.provide(Effect.either(paginate), layer)
    )

    expect(result).toEqual(
      Either.left(new NetworkError({ route, cause: null }))
    )
    expect(etagCalls).toEqual([])
  })

  it('drops the ETag for a multi-page result so the next sync reads every page', async () => {
    const { etagCalls, layer, restCalls } = makeLayer([[1, 2], [3]])

    const program = Effect.gen(function* () {
      const result = yield* paginate

      if (Option.isSome(result)) {
        yield* result.value.commitEtag
      }

      return result.pipe(Option.map((paginated) => paginated.items))
    })

    const items = await Effect.runPromise(Effect.provide(program, layer))

    expect(items).toEqual(Option.some([1, 2, 3]))
    expect(etagCalls).toEqual([{ key: etagKey, method: 'remove' }])
    expect(restCalls).toEqual([
      { hasEtagKey: true, page: 1 },
      { hasEtagKey: false, page: 2 }
    ])
  })
})
