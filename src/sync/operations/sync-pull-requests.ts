import { Effect, Either, Schema } from 'effect'
import { eq, inArray } from 'drizzle-orm'

import { pullRequests, type NewPullRequest } from '../../database/schema'
import {
  SyncHydrationFailedError,
  SyncProbeFailedError,
  type GraphQLError,
  type GraphQLErrorEntry,
  type SyncError
} from '../errors'
import {
  CombinedProbeResponseSchema,
  MultiAliasResponseSchema,
  ProbePageResponseSchema,
  PullRequestNodeSchema,
  type ProbeBucket,
  type ProbeNode,
  type PullRequestNode
} from '../schemas/github-graphql'
import type { ProbeEntry, RelationFlags, SyncResult } from '../schemas/domain'
import { Database } from '../services/database'
import { GitHubGraphQL } from '../services/github-graphql'
import { withoutLocallyWrittenColumns } from '../shared/local-writes'
import { deletePullRequestData } from './delete-pull-request'

const hydrationBatchSize = 25

const pullRequestNodeFields = `
  id
  number
  title
  body
  bodyHTML
  headRefName
  baseRefName
  state
  isDraft
  url
  createdAt
  updatedAt
  closedAt
  mergedAt
  repository {
    name
    owner { login }
  }
  author {
    login
    avatarUrl
  }
  labels(first: 50) {
    nodes { name color }
  }
  assignees(first: 50) {
    nodes { login avatarUrl }
  }
  reviewRequests(first: 20) {
    nodes {
      requestedReviewer {
        __typename
        ... on User { login avatarUrl }
        ... on Bot { login avatarUrl }
      }
    }
  }
`

// The probe reads just enough to notice a change: `updatedAt` moves on new
// commits, comments and reviews, and the fingerprint fields catch what it
// misses (checks finishing, the review decision changing). Keeping the nested
// selection to `commits(last: 1)` keeps each search at about 1 point.
const probeNodeSelection = `
  pageInfo { hasNextPage endCursor }
  nodes {
    __typename
    ... on PullRequest {
      id
      updatedAt
      state
      headRefOid
      reviewDecision
      commits(last: 1) {
        nodes { commit { statusCheckRollup { state } } }
      }
    }
  }
`

const searchQueries = {
  assigned: 'is:pr is:open assignee:@me',
  authored: 'is:pr is:open author:@me',
  reviewRequested: 'is:pr is:open review-requested:@me'
} as const

type ProbeBucketName = keyof typeof searchQueries

const relationForBucket: Record<ProbeBucketName, keyof RelationFlags> = {
  assigned: 'isAssignee',
  authored: 'isAuthor',
  reviewRequested: 'isReviewer'
}

// The first page of all three searches goes out as one request. Only a
// search with more than 100 results needs follow-up pages.
const combinedProbeQuery = `
  query ProbePullRequests($assignedQuery: String!, $authoredQuery: String!, $reviewRequestedQuery: String!) {
    assigned: search(query: $assignedQuery, type: ISSUE, first: 100) { ${probeNodeSelection} }
    authored: search(query: $authoredQuery, type: ISSUE, first: 100) { ${probeNodeSelection} }
    reviewRequested: search(query: $reviewRequestedQuery, type: ISSUE, first: 100) { ${probeNodeSelection} }
    rateLimit { cost limit remaining resetAt }
  }
`

// NB: the variable is named $searchQuery rather than $query because
// @octokit/graphql reserves the `query` key on its variables bag for the
// GraphQL document itself and rejects any caller that passes `query` as a
// variable name.
const probePageQuery = `
  query ProbePullRequestsPage($searchQuery: String!, $cursor: String) {
    search(query: $searchQuery, type: ISSUE, first: 100, after: $cursor) { ${probeNodeSelection} }
    rateLimit { cost limit remaining resetAt }
  }
`

export function buildFingerprint(node: ProbeNode): string {
  const rollupState =
    node.commits?.nodes[0]?.commit.statusCheckRollup?.state ?? 'none'

  return [
    node.headRefOid ?? 'none',
    rollupState,
    node.reviewDecision ?? 'none'
  ].join('|')
}

function buildMultiAliasQuery(idCount: number): string {
  const aliases = Array.from(
    { length: idCount },
    (_, index) =>
      `pr${index}: node(id: $id${index}) { ... on PullRequest { __typename ${pullRequestNodeFields} } }`
  )
  const variableSignatures = Array.from(
    { length: idCount },
    (_, index) => `$id${index}: ID!`
  ).join(', ')

  return `
    query HydratePullRequests(${variableSignatures}) {
      ${aliases.join('\n')}
      rateLimit { cost limit remaining resetAt }
    }
  `
}

function ingestProbeNodes(
  entries: Map<string, ProbeEntry>,
  nodes: ReadonlyArray<ProbeNode>,
  relation: keyof RelationFlags
): void {
  for (const node of nodes) {
    if (node.__typename !== 'PullRequest') {
      continue
    }

    const existing = entries.get(node.id)

    if (existing) {
      existing[relation] = true
      continue
    }

    entries.set(node.id, {
      fingerprint: buildFingerprint(node),
      id: node.id,
      reviewDecision: node.reviewDecision ?? null,
      updatedAt: node.updatedAt,
      isAuthor: relation === 'isAuthor',
      isAssignee: relation === 'isAssignee',
      isReviewer: relation === 'isReviewer'
    })
  }
}

const probeFailed = (cause: unknown) =>
  new SyncProbeFailedError({ cause }) as SyncError

// Reads the remaining pages of one search, starting after `cursor`.
const probeRemainingPages = (
  bucket: ProbeBucketName,
  startCursor: string | null,
  entries: Map<string, ProbeEntry>
): Effect.Effect<number, SyncError, GitHubGraphQL> =>
  Effect.gen(function* () {
    const graphql = yield* GitHubGraphQL
    let cursor = startCursor
    let totalCost = 0

    while (true) {
      const response = yield* graphql
        .query(
          probePageQuery,
          { searchQuery: searchQueries[bucket], cursor },
          ProbePageResponseSchema
        )
        .pipe(Effect.mapError(probeFailed))

      ingestProbeNodes(
        entries,
        response.search.nodes,
        relationForBucket[bucket]
      )
      totalCost += response.rateLimit.cost

      if (!response.search.pageInfo.hasNextPage) {
        break
      }

      cursor = response.search.pageInfo.endCursor
    }

    return totalCost
  })

function transformNode(
  node: PullRequestNode,
  entry: ProbeEntry,
  now: string
): NewPullRequest {
  return {
    fingerprint: entry.fingerprint,
    id: node.id,
    number: node.number,
    title: node.title,
    body: node.body,
    bodyHtml: node.bodyHTML,
    headRefName: node.headRefName,
    baseRefName: node.baseRefName,
    state: node.state,
    url: node.url,
    repositoryOwner: node.repository.owner.login,
    repositoryName: node.repository.name,
    authorLogin: node.author?.login ?? null,
    authorAvatarUrl: node.author?.avatarUrl ?? null,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    closedAt: node.closedAt,
    mergedAt: node.mergedAt,
    isDraft: node.isDraft,
    isAuthor: entry.isAuthor,
    isAssignee: entry.isAssignee,
    isReviewer: entry.isReviewer,
    labels: JSON.stringify(
      node.labels.nodes.map((label) => ({
        name: label.name,
        color: label.color
      }))
    ),
    assignees: JSON.stringify(
      node.assignees.nodes.map((assignee) => ({
        login: assignee.login,
        avatarUrl: assignee.avatarUrl
      }))
    ),
    reviewDecision: entry.reviewDecision,
    requestedReviewers: JSON.stringify(
      node.reviewRequests.nodes.flatMap((entry) => {
        const reviewer = entry.requestedReviewer

        if (
          !reviewer ||
          (reviewer.__typename !== 'User' && reviewer.__typename !== 'Bot')
        ) {
          return []
        }

        const user = reviewer as { login: string; avatarUrl: string }

        return [{ login: user.login, avatarUrl: user.avatarUrl }]
      })
    ),
    syncedAt: now
  }
}

// `fetchedAt` is when the request for `record` went out. If the user changed
// the pull request in the app since, the stored values of the fields they
// changed are newer than the fetched ones, so they are kept.
const persistPullRequest = (record: NewPullRequest, fetchedAt: number) =>
  Effect.gen(function* () {
    const database = yield* Database

    yield* database.use('persistPullRequest', (db) => {
      db.insert(pullRequests)
        .values(record)
        .onConflictDoUpdate({
          target: pullRequests.id,
          set: withoutLocallyWrittenColumns(
            {
              body: record.body,
              bodyHtml: record.bodyHtml,
              title: record.title,
              number: record.number,
              headRefName: record.headRefName,
              baseRefName: record.baseRefName,
              state: record.state,
              url: record.url,
              repositoryOwner: record.repositoryOwner,
              repositoryName: record.repositoryName,
              authorLogin: record.authorLogin,
              authorAvatarUrl: record.authorAvatarUrl,
              createdAt: record.createdAt,
              updatedAt: record.updatedAt,
              closedAt: record.closedAt,
              mergedAt: record.mergedAt,
              isDraft: record.isDraft,
              isAuthor: record.isAuthor,
              isAssignee: record.isAssignee,
              isReviewer: record.isReviewer,
              labels: record.labels,
              assignees: record.assignees,
              requestedReviewers: record.requestedReviewers,
              reviewDecision: record.reviewDecision,
              fingerprint: record.fingerprint,
              syncedAt: record.syncedAt
            },
            record.id,
            fetchedAt
          )
        })
        .run()
    })
  })

interface KnownRow extends RelationFlags {
  fingerprint: string | null
  id: string
  reviewDecision: string | null
  updatedAt: string
}

const getKnownRows = (ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (ids.length === 0) {
      return new Map<string, KnownRow>()
    }

    const database = yield* Database

    const rows: KnownRow[] = yield* database.use('getKnownRows', (db) =>
      db
        .select({
          fingerprint: pullRequests.fingerprint,
          id: pullRequests.id,
          isAssignee: pullRequests.isAssignee,
          isAuthor: pullRequests.isAuthor,
          isReviewer: pullRequests.isReviewer,
          reviewDecision: pullRequests.reviewDecision,
          updatedAt: pullRequests.updatedAt
        })
        .from(pullRequests)
        .where(inArray(pullRequests.id, ids as string[]))
        .all()
    )

    return new Map(rows.map((row) => [row.id, row]))
  })

function haveRelationFlagsChanged(entry: ProbeEntry, known: KnownRow): boolean {
  return (
    entry.isAuthor !== known.isAuthor ||
    entry.isAssignee !== known.isAssignee ||
    entry.isReviewer !== known.isReviewer
  )
}

const updateProbeFields = (entry: ProbeEntry) =>
  Effect.gen(function* () {
    const database = yield* Database
    const now = new Date().toISOString()

    yield* database.use('updateProbeFields', (db) => {
      db.update(pullRequests)
        .set({
          fingerprint: entry.fingerprint,
          isAuthor: entry.isAuthor,
          isAssignee: entry.isAssignee,
          isReviewer: entry.isReviewer,
          reviewDecision: entry.reviewDecision,
          syncedAt: now
        })
        .where(eq(pullRequests.id, entry.id))
        .run()
    })
  })

// GitHub answers a multi-alias query with partial data when some aliases
// fail: the failed aliases are null and `errors` names them by path. A node
// that was deleted or that the viewer lost access to fails with NOT_FOUND or
// FORBIDDEN, which means the pull request is gone for us.
const missingNodeErrorTypes = new Set(['FORBIDDEN', 'NOT_FOUND'])

const decodePullRequestNode = Schema.decodeUnknownEither(
  Schema.NullOr(PullRequestNodeSchema)
)

interface HydrationBatch {
  // Ids whose alias resolved, with null for pull requests that are gone.
  // Ids absent from the map could not be read and must be left alone.
  nodes: Map<string, PullRequestNode | null>
  failedIds: ReadonlyArray<string>
}

function aliasIndexOf(path: GraphQLErrorEntry['path']): number | null {
  const alias = path?.[0]

  if (typeof alias !== 'string') {
    return null
  }

  const match = /^pr(\d+)$/.exec(alias)

  return match ? Number(match[1]) : null
}

interface AliasErrors {
  failed: Set<number>
  missing: Set<number>
}

// Sorts the errors by the alias they belong to. Returns null when an error is
// not tied to an alias, since then the whole request failed.
function groupAliasErrors(
  chunk: ReadonlyArray<string>,
  errors: GraphQLError['errors']
): AliasErrors | null {
  const grouped: AliasErrors = { failed: new Set(), missing: new Set() }

  for (const entry of errors) {
    const index = aliasIndexOf(entry.path)

    if (index === null || index >= chunk.length) {
      return null
    }

    const isMissing =
      entry.path?.length === 1 && missingNodeErrorTypes.has(entry.type ?? '')

    if (isMissing) {
      grouped.missing.add(index)
    } else {
      grouped.failed.add(index)
    }
  }

  return grouped
}

// The node one alias resolved to, null when the pull request is gone, or
// undefined when it could not be read.
function resolveAlias(
  data: Record<string, unknown>,
  index: number,
  aliasErrors: AliasErrors
): PullRequestNode | null | undefined {
  if (aliasErrors.failed.has(index)) {
    return
  }

  if (aliasErrors.missing.has(index)) {
    return null
  }

  const decoded = decodePullRequestNode(data[`pr${index}`] ?? null)

  return Either.isRight(decoded) ? decoded.right : undefined
}

// Splits a partial response into the aliases that resolved and those that
// failed. Returns null when the data can't be used at all.
function readPartialHydration(
  chunk: ReadonlyArray<string>,
  error: GraphQLError
): HydrationBatch | null {
  const aliasErrors = groupAliasErrors(chunk, error.errors)

  if (!aliasErrors || typeof error.data !== 'object' || error.data === null) {
    return null
  }

  const data = error.data as Record<string, unknown>
  const failedIds: string[] = []
  const nodes = new Map<string, PullRequestNode | null>()

  chunk.forEach((id, index) => {
    const node = resolveAlias(data, index, aliasErrors)

    if (node === undefined) {
      failedIds.push(id)
    } else {
      nodes.set(id, node)
    }
  })

  return { failedIds, nodes }
}

function batchFromResponse(
  chunk: ReadonlyArray<string>,
  response: Record<string, unknown>
): HydrationBatch {
  const nodes = new Map<string, PullRequestNode | null>()

  chunk.forEach((id, index) => {
    const node = response[`pr${index}`] as PullRequestNode | null | undefined

    nodes.set(id, node ?? null)
  })

  return { failedIds: [], nodes }
}

const hydrateBatch = (
  chunk: ReadonlyArray<string>
): Effect.Effect<HydrationBatch, SyncHydrationFailedError, GitHubGraphQL> =>
  Effect.gen(function* () {
    const graphql = yield* GitHubGraphQL
    const query = buildMultiAliasQuery(chunk.length)
    const variables: Record<string, unknown> = {}

    for (let index = 0; index < chunk.length; index++) {
      variables[`id${index}`] = chunk[index]
    }

    return yield* graphql
      .query(query, variables, MultiAliasResponseSchema)
      .pipe(
        Effect.map((response) => batchFromResponse(chunk, response)),
        Effect.catchAll((cause) => {
          const partial =
            cause._tag === 'GraphQLError'
              ? readPartialHydration(chunk, cause)
              : null

          if (partial) {
            return Effect.succeed(partial)
          }

          return Effect.fail(
            new SyncHydrationFailedError({ ids: chunk, cause })
          )
        })
      )
  })

// Hydrates in batches. A failed batch is reported in `failures` and its ids
// are left out of `nodes`, so the batches that worked are still used.
const hydratePullRequestNodes = (
  ids: ReadonlyArray<string>
): Effect.Effect<
  {
    failures: ReadonlyArray<SyncHydrationFailedError>
    nodes: Map<string, PullRequestNode | null>
  },
  never,
  GitHubGraphQL
> =>
  Effect.gen(function* () {
    const failures: SyncHydrationFailedError[] = []
    const nodes = new Map<string, PullRequestNode | null>()

    for (let offset = 0; offset < ids.length; offset += hydrationBatchSize) {
      const chunk = ids.slice(offset, offset + hydrationBatchSize)
      const batch = yield* hydrateBatch(chunk).pipe(Effect.either)

      if (Either.isLeft(batch)) {
        failures.push(batch.left)
        continue
      }

      for (const [id, node] of batch.right.nodes) {
        nodes.set(id, node)
      }

      if (batch.right.failedIds.length > 0) {
        failures.push(
          new SyncHydrationFailedError({
            ids: batch.right.failedIds,
            cause: 'Some pull requests in the batch could not be read'
          })
        )
      }
    }

    return { failures, nodes }
  })

const probeAllRelations = (
  entries: Map<string, ProbeEntry>
): Effect.Effect<number, SyncError, GitHubGraphQL> =>
  Effect.gen(function* () {
    const graphql = yield* GitHubGraphQL

    const response = yield* graphql
      .query(
        combinedProbeQuery,
        {
          assignedQuery: searchQueries.assigned,
          authoredQuery: searchQueries.authored,
          reviewRequestedQuery: searchQueries.reviewRequested
        },
        CombinedProbeResponseSchema
      )
      .pipe(Effect.mapError(probeFailed))

    let totalCost = response.rateLimit.cost

    const buckets: ReadonlyArray<ProbeBucketName> = [
      'authored',
      'assigned',
      'reviewRequested'
    ]

    for (const bucket of buckets) {
      const firstPage: ProbeBucket = response[bucket]

      ingestProbeNodes(entries, firstPage.nodes, relationForBucket[bucket])

      if (firstPage.pageInfo.hasNextPage) {
        totalCost += yield* probeRemainingPages(
          bucket,
          firstPage.pageInfo.endCursor,
          entries
        )
      }
    }

    return totalCost
  })

function collectIdsNeedingHydration(
  entries: Map<string, ProbeEntry>,
  knownRows: ReadonlyMap<string, KnownRow>
): string[] {
  const ids: string[] = []

  for (const entry of entries.values()) {
    const known = knownRows.get(entry.id)

    if (!known || known.updatedAt !== entry.updatedAt) {
      ids.push(entry.id)
    }
  }

  return ids
}

const hydrateAndPersistPullRequests = (
  entries: Map<string, ProbeEntry>,
  ids: ReadonlyArray<string>,
  now: string
): Effect.Effect<
  { errors: ReadonlyArray<string>; syncedCount: number },
  SyncError,
  Database | GitHubGraphQL
> =>
  Effect.gen(function* () {
    const errors: string[] = []
    let syncedCount = 0

    const fetchedAt = Date.now()
    const hydrated = yield* hydratePullRequestNodes(ids)

    for (const failure of hydrated.failures) {
      errors.push(`Failed to hydrate PRs: ${String(failure.cause)}`)
    }

    for (const id of ids) {
      const node = hydrated.nodes.get(id)
      const entry = entries.get(id)

      if (!node || node.__typename !== 'PullRequest' || !entry) {
        continue
      }

      yield* persistPullRequest(transformNode(node, entry, now), fetchedAt)
      syncedCount++
    }

    return { errors, syncedCount }
  })

// Writes the relation flags, fingerprint and review decision of pull requests
// that were not hydrated, but only for rows where one of them moved. The probe
// runs every few seconds, so skipping no-op writes keeps the database quiet.
// Returns whether a relation flag or review decision changed, since either
// changes what the list shows. A review decision can move without bumping
// `updatedAt`, e.g. when a branch rule changes.
const refreshUnchangedProbeFields = (
  entries: Map<string, ProbeEntry>,
  hydratedIds: ReadonlySet<string>,
  knownRows: ReadonlyMap<string, KnownRow>
) =>
  Effect.gen(function* () {
    let listChanged = false

    for (const entry of entries.values()) {
      const known = knownRows.get(entry.id)

      if (hydratedIds.has(entry.id) || !known) {
        continue
      }

      const flagsChanged = haveRelationFlagsChanged(entry, known)
      const reviewDecisionChanged =
        entry.reviewDecision !== known.reviewDecision

      if (
        !flagsChanged &&
        !reviewDecisionChanged &&
        entry.fingerprint === known.fingerprint
      ) {
        continue
      }

      listChanged = listChanged || flagsChanged || reviewDecisionChanged

      yield* updateProbeFields(entry)
    }

    return listChanged
  })

export const syncPullRequests: Effect.Effect<
  SyncResult,
  SyncError,
  Database | GitHubGraphQL
> = Effect.gen(function* () {
  const now = new Date().toISOString()
  const entries = new Map<string, ProbeEntry>()

  const totalProbeCost = yield* probeAllRelations(entries)
  const allIds = Array.from(entries.keys())

  yield* Effect.logInfo(
    `[Sync] Probe returned ${allIds.length} PRs (cost=${totalProbeCost})`
  )

  const knownRows = yield* getKnownRows(allIds)
  const idsNeedingHydration = collectIdsNeedingHydration(entries, knownRows)
  const needsHydration = idsNeedingHydration.length > 0

  let errors: ReadonlyArray<string> = []
  let syncedCount = 0

  if (needsHydration) {
    yield* Effect.logInfo(
      `[Sync] Hydrating ${idsNeedingHydration.length}/${allIds.length} changed PRs`
    )

    const hydration = yield* hydrateAndPersistPullRequests(
      entries,
      idsNeedingHydration,
      now
    )

    errors = hydration.errors
    syncedCount = hydration.syncedCount
  }

  const listChanged = yield* refreshUnchangedProbeFields(
    entries,
    new Set(idsNeedingHydration),
    knownRows
  )

  return {
    synced: syncedCount,
    syncedIds: new Set(entries.keys()),
    errors,
    hasChanges: needsHydration || listChanged
  }
}).pipe(Effect.withSpan('sync.pullRequests'))

export const syncStalePullRequests = (
  syncedIds: ReadonlySet<string>
): Effect.Effect<number, SyncError, Database | GitHubGraphQL> =>
  Effect.gen(function* () {
    const database = yield* Database

    const localOpen = yield* database.use('syncStale.select', (db) =>
      db
        .select({ id: pullRequests.id })
        .from(pullRequests)
        .where(eq(pullRequests.state, 'OPEN'))
        .all()
    )

    const stale = localOpen
      .map((row) => row.id)
      .filter((id) => !syncedIds.has(id))

    if (stale.length === 0) {
      return 0
    }

    yield* Effect.logInfo(
      `Found ${stale.length} stale PRs still marked OPEN locally`
    )

    const fetchedAt = Date.now()
    const hydrated = yield* hydratePullRequestNodes(stale)

    for (const failure of hydrated.failures) {
      yield* Effect.logWarning(
        `Failed to read ${failure.ids.length} stale PRs: ${String(failure.cause)}`
      )
    }

    const now = new Date().toISOString()
    let deleted = 0
    let updated = 0

    for (const id of stale) {
      // Ids from a failed batch are absent; leave them for the next run
      // rather than treating them as gone.
      if (!hydrated.nodes.has(id)) {
        continue
      }

      const node = hydrated.nodes.get(id)

      if (!node || node.__typename !== 'PullRequest') {
        yield* deletePullRequestData(id)
        deleted++
        continue
      }

      yield* database.use('syncStale.update', (db) => {
        db.update(pullRequests)
          .set(
            withoutLocallyWrittenColumns(
              {
                state: node.state,
                closedAt: node.closedAt,
                mergedAt: node.mergedAt,
                updatedAt: node.updatedAt,
                // A stale-but-still-open PR did not appear in any of the three
                // viewer-scoped search probes (author/assignee/review-requested),
                // so by definition the viewer is no longer in any of those
                // relations. Reset the flags so the PR drops out of those filters
                // instead of lingering with outdated relation state.
                isAuthor: false,
                isAssignee: false,
                isReviewer: false,
                syncedAt: now
              },
              id,
              fetchedAt
            )
          )
          .where(eq(pullRequests.id, id))
          .run()
      })

      updated++
    }

    if (deleted > 0) {
      yield* Effect.logInfo(`Deleted ${deleted} inaccessible PRs`)
    }

    return updated + deleted
  }).pipe(Effect.withSpan('sync.stalePullRequests'))
