import { Effect, Option } from 'effect'
import { eq } from 'drizzle-orm'
import { graphql } from '@octokit/graphql'
import { Octokit, type RestEndpointMethodTypes } from '@octokit/rest'

import { pullRequests, type NewPullRequest } from '../../../database/schema'
import { getPullRequest, getPullRequestDetails } from '../../bootstrap'
import { MemoryCache } from '../../memory-cache'
import {
  broadcastPullRequestResourceEvents,
  broadcastResourceUpdated
} from '../../send-resource-events'
import { syncPullRequestDetails } from '../../../sync/operations/sync-pull-request-details'
import { BackgroundSyncer } from '../../../sync/services/background-syncer'
import { Database } from '../../../sync/services/database'
import { EtagStore } from '../../../sync/services/etag-store'
import { NotFoundError } from '../../../sync/errors'
import {
  localWriteKeys,
  trackLocalWrite,
  type PullRequestWriteField
} from '../../../sync/shared/local-writes'
import { Repository } from '../../services/repository'
import type {
  MergeAutomation,
  MergeMethod,
  MergeQueueEntryState,
  MergeRequirement
} from '../../../types/merge-requirements'
import type { PullRequest } from '../../../types/pull-request'
import { OctokitError, ValidationError } from '../errors'
import { octokitErrorOf } from '../octokit-error'

const cacheTtl = 5 * 60 * 1000

interface RepoSettings {
  allowMergeCommit: boolean
  allowRebaseMerge: boolean
  allowSquashMerge: boolean
}

interface BranchProtection {
  requireCodeOwnerReview: boolean
  requireConversationResolution: boolean
  requiredApprovingReviewCount: number
  requiresStrictStatusChecks: boolean
}

const repoSettingsCache = new MemoryCache<RepoSettings>()
const branchProtectionCache = new MemoryCache<BranchProtection | null>()

const broadcastPullRequestUpdate = (
  pullRequestId: string,
  data: PullRequest | null
) =>
  Effect.sync(() => {
    broadcastResourceUpdated({
      data,
      pullRequestId,
      type: 'pull-request'
    })
  })

// Writes local changes to a pull request row, then reloads it and broadcasts
// the fresh copy to the renderer.
const updateStoredPullRequest = (
  operation: string,
  pullRequestId: string,
  values: Partial<NewPullRequest>
) =>
  Effect.gen(function* () {
    const database = yield* Database

    yield* database.use(operation, (db) => {
      db.update(pullRequests)
        .set(values)
        .where(eq(pullRequests.id, pullRequestId))
        .run()
    })

    const updated = yield* Effect.promise(() => getPullRequest(pullRequestId))

    yield* broadcastPullRequestUpdate(pullRequestId, updated)

    return updated
  })

const broadcastResourceEvents = (pullRequestId: string) =>
  Effect.promise(() => broadcastPullRequestResourceEvents(pullRequestId))

export const clearFocusedPullRequest = Effect.gen(function* () {
  const syncer = yield* BackgroundSyncer

  yield* Effect.forkDaemon(
    syncer
      .setFocusedPullRequest(null)
      .pipe(
        Effect.catchAll((error) =>
          Effect.sync(() => console.error('Failed to clear focused PR:', error))
        )
      )
  )

  return { success: true } as const
})

export const setFocusedPullRequest = (pullRequestId: string) =>
  Effect.gen(function* () {
    const syncer = yield* BackgroundSyncer

    yield* Effect.forkDaemon(
      syncer
        .setFocusedPullRequest(pullRequestId)
        .pipe(
          Effect.catchAll((error) =>
            Effect.sync(() => console.error('Failed to set focused PR:', error))
          )
        )
    )

    return { success: true } as const
  })

export const activatePullRequest = (pullRequestId: string) =>
  Effect.gen(function* () {
    const database = yield* Database
    const repository = yield* Repository
    const syncer = yield* BackgroundSyncer
    const etagStore = yield* EtagStore

    const pullRequest = yield* repository.findPullRequestById(pullRequestId)

    yield* syncer.markPullRequestActive(pullRequestId)

    if (pullRequest) {
      // Opening a pull request is what marks it read. Stamp it before forking
      // so the sidebar's unread indicator clears immediately rather than
      // waiting for the details sync below to finish.
      yield* database.use('activatePullRequest.markViewed', (db) => {
        db.update(pullRequests)
          .set({ lastViewedAt: new Date().toISOString() })
          .where(eq(pullRequests.id, pullRequestId))
          .run()
      })

      const viewed = yield* Effect.promise(() => getPullRequest(pullRequestId))

      yield* broadcastPullRequestUpdate(pullRequestId, viewed)

      const work = Effect.gen(function* () {
        for (const endpointType of [
          'checks',
          'commits',
          'files',
          'issue_comments',
          'pr-head-sha',
          'review_comments',
          'reviews'
        ]) {
          yield* etagStore
            .remove({ endpointType, resourceId: pullRequestId })
            .pipe(Effect.catchAll(() => Effect.void))
        }

        yield* syncPullRequestDetails({
          owner: pullRequest.repositoryOwner,
          pullNumber: pullRequest.number,
          pullRequestId,
          repositoryName: pullRequest.repositoryName
        }).pipe(
          Effect.catchAll((error) =>
            Effect.sync(() =>
              console.error(
                `Failed to sync details for activated PR ${pullRequestId}:`,
                error
              )
            )
          )
        )

        yield* broadcastResourceEvents(pullRequestId)
      })

      yield* Effect.forkDaemon(work)
    }

    return { success: true } as const
  })

// Hiding is local to this app; nothing is sent to GitHub.
export const setPullRequestHidden = (input: {
  hidden: boolean
  pullRequestId: string
}) =>
  Effect.gen(function* () {
    const repository = yield* Repository

    yield* repository.requirePullRequestById(input.pullRequestId)

    return yield* updateStoredPullRequest(
      'setPullRequestHidden.update',
      input.pullRequestId,
      { hiddenAt: input.hidden ? new Date().toISOString() : null }
    )
  })

export const fetchPullRequestDetails = (pullRequestId: string) =>
  Effect.tryPromise({
    try: () => getPullRequestDetails(pullRequestId),
    catch: (cause) =>
      new OctokitError({
        message:
          cause instanceof Error ? cause.message : 'Failed to load details',
        operation: 'getPullRequestDetails',
        status: 500
      })
  }).pipe(
    Effect.flatMap((details) =>
      details
        ? Effect.succeed(details)
        : Effect.fail(
            new NotFoundError({
              resourceId: pullRequestId,
              route: 'pull-request.details'
            })
          )
    )
  )

export interface UpdatePullRequestInput {
  readonly body?: string
  readonly isDraft?: boolean
  readonly owner: string
  readonly pullNumber: number
  readonly pullRequestId: string
  readonly repo: string
  readonly state?: 'closed' | 'open'
  readonly title?: string
  readonly token: string
}

const convertToDraftMutation = `mutation ConvertPullRequestToDraft($id: ID!) {
  convertPullRequestToDraft(input: { pullRequestId: $id }) {
    pullRequest { id isDraft }
  }
}`

const markReadyForReviewMutation = `mutation MarkPullRequestReadyForReview($id: ID!) {
  markPullRequestReadyForReview(input: { pullRequestId: $id }) {
    pullRequest { id isDraft }
  }
}`

// The title, body and state fields the input sets, as GitHub's REST API
// names them.
function restFieldsOf(
  input: UpdatePullRequestInput
): Partial<Pick<UpdatePullRequestInput, 'body' | 'state' | 'title'>> {
  return {
    ...(input.title !== undefined && { title: input.title }),
    ...(input.body !== undefined && { body: input.body }),
    ...(input.state !== undefined && { state: input.state })
  }
}

async function sendPullRequestUpdate(
  input: UpdatePullRequestInput
): Promise<void> {
  const restFields = restFieldsOf(input)

  if (Object.keys(restFields).length > 0) {
    const octokit = new Octokit({ auth: input.token })

    await octokit.rest.pulls.update({
      owner: input.owner,
      pull_number: input.pullNumber,
      repo: input.repo,
      ...restFields
    })
  }

  if (input.isDraft === undefined) {
    return
  }

  const client = graphql.defaults({
    headers: { authorization: `token ${input.token}` }
  })

  await client(
    input.isDraft ? convertToDraftMutation : markReadyForReviewMutation,
    { id: input.pullRequestId }
  )
}

function storedStateOf(
  state: UpdatePullRequestInput['state'],
  currentState: string
): string {
  if (state === 'closed') {
    return 'CLOSED'
  }

  if (state === 'open') {
    return 'OPEN'
  }

  return currentState
}

// The fields the input changes, so a sync that fetched the pull request
// before the update lands does not write their old values back.
function writtenFieldsOf(
  input: UpdatePullRequestInput
): PullRequestWriteField[] {
  return (['body', 'isDraft', 'state', 'title'] as const).filter(
    (field) => input[field] !== undefined
  )
}

// The columns to write locally after a successful update. Only fields the
// input sets are included.
export function storedPullRequestChanges(
  input: UpdatePullRequestInput,
  currentState: string,
  now: string
) {
  return {
    ...(input.title !== undefined && { title: input.title }),
    ...(input.body !== undefined && { body: input.body }),
    ...(input.state !== undefined && {
      state: storedStateOf(input.state, currentState)
    }),
    ...(input.isDraft !== undefined && { isDraft: input.isDraft }),
    updatedAt: now
  }
}

export const updatePullRequest = (input: UpdatePullRequestInput) =>
  Effect.gen(function* () {
    if (input.title !== undefined && input.title.trim() === '') {
      return yield* Effect.fail(
        new ValidationError({ field: 'title', message: 'cannot be empty' })
      )
    }

    const repository = yield* Repository

    const pullRequest = yield* repository.requirePullRequestById(
      input.pullRequestId
    )

    // Tracked so a sync that fetched the pull request before this lands does
    // not write the old values back over it.
    return yield* trackLocalWrite(
      writtenFieldsOf(input).map((field) =>
        localWriteKeys.pullRequest(input.pullRequestId, field)
      ),
      Effect.gen(function* () {
        yield* Effect.tryPromise({
          try: () => sendPullRequestUpdate(input),
          catch: octokitErrorOf('updatePullRequest')
        })

        return yield* updateStoredPullRequest(
          'updatePullRequest.update',
          input.pullRequestId,
          storedPullRequestChanges(
            input,
            pullRequest.state,
            new Date().toISOString()
          )
        )
      })
    )
  })

interface GraphQLMergeState {
  baseRefName: string
  isDraft: boolean
  mergeable: string
  mergeStateStatus: string
  requiredChecksPassing: boolean
  reviewDecision: string | null
  totalReviewThreads: number
  unresolvedReviewThreads: number
}

interface StatusCheckContext {
  conclusion?: string | null
  isRequired: boolean
  state?: string
}

interface StatusCheckRollup {
  contexts: {
    nodes: StatusCheckContext[]
  }
  state: string
}

type GraphQLMergeMethod = 'MERGE' | 'REBASE' | 'SQUASH'

interface GraphQLMergeAutomationNode {
  autoMergeRequest: {
    enabledAt: string | null
    enabledBy: { login: string } | null
    mergeMethod: GraphQLMergeMethod | null
  } | null
  isMergeQueueEnabled: boolean
  mergeQueue: {
    configuration: { mergeMethod: GraphQLMergeMethod | null } | null
  } | null
  mergeQueueEntry: {
    enqueuedAt: string | null
    estimatedTimeToMerge: number | null
    position: number | null
    state: MergeQueueEntryState
  } | null
  viewerCanDisableAutoMerge: boolean
  viewerCanEnableAutoMerge: boolean
}

interface GraphQLMergeStateResponse {
  node: GraphQLMergeAutomationNode & {
    baseRefName: string
    commits: {
      nodes: Array<{
        commit: {
          statusCheckRollup: StatusCheckRollup | null
        }
      }>
    }
    isDraft: boolean
    mergeable: string
    mergeStateStatus: string
    reviewDecision: string | null
    reviewThreads: {
      nodes: Array<{ isResolved: boolean }>
      totalCount: number
    }
  }
}

const mergeStateQuery = `
  query MergeState($id: ID!, $number: Int!) {
    node(id: $id) {
      ... on PullRequest {
        autoMergeRequest {
          enabledAt
          enabledBy {
            login
          }
          mergeMethod
        }
        baseRefName
        isDraft
        isMergeQueueEnabled
        mergeable
        mergeQueue {
          configuration {
            mergeMethod
          }
        }
        mergeQueueEntry {
          enqueuedAt
          estimatedTimeToMerge
          position
          state
        }
        mergeStateStatus
        reviewDecision
        viewerCanDisableAutoMerge
        viewerCanEnableAutoMerge
        reviewThreads(first: 100) {
          totalCount
          nodes {
            isResolved
          }
        }
        commits(last: 1) {
          nodes {
            commit {
              statusCheckRollup {
                state
                contexts(first: 100) {
                  nodes {
                    ... on CheckRun {
                      conclusion
                      isRequired(pullRequestNumber: $number)
                    }
                    ... on StatusContext {
                      state
                      isRequired(pullRequestNumber: $number)
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`

const passingCheckConclusions = new Set(['NEUTRAL', 'SKIPPED', 'SUCCESS'])

const isRequiredCheckPassing = (check: StatusCheckContext): boolean => {
  if ('conclusion' in check) {
    return passingCheckConclusions.has(check.conclusion ?? '')
  }

  if ('state' in check) {
    return check.state === 'SUCCESS'
  }

  return true
}

const areRequiredChecksPassing = (
  rollup: StatusCheckRollup | null | undefined
): boolean => {
  if (!rollup) {
    return true
  }

  return rollup.contexts.nodes.every(
    (check) => !check.isRequired || isRequiredCheckPassing(check)
  )
}

const graphQLClient = (token: string) =>
  graphql.defaults({
    headers: { authorization: `token ${token}` }
  })

const toMergeMethod = (
  method: GraphQLMergeMethod | null | undefined
): MergeMethod | null => {
  switch (method) {
    case 'MERGE':
      return 'merge'
    case 'REBASE':
      return 'rebase'
    case 'SQUASH':
      return 'squash'
    default:
      return null
  }
}

export function toMergeAutomation(
  node: GraphQLMergeAutomationNode
): MergeAutomation {
  const autoMerge = node.autoMergeRequest
  const queueEntry = node.mergeQueueEntry

  return {
    autoMergeRequest: autoMerge
      ? {
          enabledAt: autoMerge.enabledAt,
          enabledByLogin: autoMerge.enabledBy?.login ?? null,
          mergeMethod: node.isMergeQueueEnabled
            ? null
            : toMergeMethod(autoMerge.mergeMethod)
        }
      : null,
    isMergeQueueEnabled: node.isMergeQueueEnabled,
    mergeQueueEntry: queueEntry
      ? {
          enqueuedAt: queueEntry.enqueuedAt,
          estimatedTimeToMerge: queueEntry.estimatedTimeToMerge,
          position: queueEntry.position,
          state: queueEntry.state
        }
      : null,
    mergeQueueMethod: toMergeMethod(
      node.mergeQueue?.configuration?.mergeMethod
    ),
    viewerCanDisableAutoMerge: node.viewerCanDisableAutoMerge,
    viewerCanEnableAutoMerge: node.viewerCanEnableAutoMerge
  }
}

async function fetchMergeStateGraphQL(
  token: string,
  nodeId: string,
  pullNumber: number
): Promise<{ automation: MergeAutomation; state: GraphQLMergeState }> {
  const response = await graphQLClient(token)<GraphQLMergeStateResponse>(
    mergeStateQuery,
    {
      id: nodeId,
      number: pullNumber
    }
  )

  const node = response.node
  const rollup = node.commits.nodes[0]?.commit.statusCheckRollup
  const threads = node.reviewThreads.nodes
  const unresolved = threads.filter((thread) => !thread.isResolved).length

  return {
    automation: toMergeAutomation(node),
    state: {
      baseRefName: node.baseRefName,
      isDraft: node.isDraft,
      mergeable: node.mergeable,
      mergeStateStatus: node.mergeStateStatus,
      requiredChecksPassing: areRequiredChecksPassing(rollup),
      reviewDecision: node.reviewDecision,
      totalReviewThreads: node.reviewThreads.totalCount,
      unresolvedReviewThreads: unresolved
    }
  }
}

async function fetchRepoSettings(
  token: string,
  owner: string,
  repo: string
): Promise<RepoSettings> {
  const cacheKey = `${owner}/${repo}`
  const cached = repoSettingsCache.get(cacheKey)

  if (cached) {
    return cached
  }

  const octokit = new Octokit({ auth: token })
  const { data } = await octokit.rest.repos.get({ owner, repo })

  const settings: RepoSettings = {
    allowMergeCommit: data.allow_merge_commit ?? true,
    allowRebaseMerge: data.allow_rebase_merge ?? true,
    allowSquashMerge: data.allow_squash_merge ?? true
  }

  repoSettingsCache.set(cacheKey, settings, cacheTtl)

  return settings
}

interface BranchProtectionData {
  required_conversation_resolution?: { enabled?: boolean }
  required_pull_request_reviews?: {
    require_code_owner_reviews?: boolean
    required_approving_review_count?: number
  }
  required_status_checks?: { strict?: boolean }
}

type BranchRuleData =
  RestEndpointMethodTypes['repos']['getBranchRules']['response']['data'][number]

const isNotFoundError = (error: unknown): boolean =>
  error instanceof Error &&
  'status' in error &&
  (error as { status: number }).status === 404

const toBranchProtection = (data: BranchProtectionData): BranchProtection => ({
  requireCodeOwnerReview:
    data.required_pull_request_reviews?.require_code_owner_reviews ?? false,
  requireConversationResolution:
    data.required_conversation_resolution?.enabled ?? false,
  requiredApprovingReviewCount:
    data.required_pull_request_reviews?.required_approving_review_count ?? 0,
  requiresStrictStatusChecks: data.required_status_checks?.strict ?? false
})

// Repositories can protect a branch with classic branch protection, rulesets,
// or both. GitHub enforces the union, so the strictest setting of each wins.
const combineBranchProtection = (
  first: BranchProtection | null,
  second: BranchProtection | null
): BranchProtection | null => {
  if (!first || !second) {
    return first ?? second
  }

  return {
    requireCodeOwnerReview:
      first.requireCodeOwnerReview || second.requireCodeOwnerReview,
    requireConversationResolution:
      first.requireConversationResolution ||
      second.requireConversationResolution,
    requiredApprovingReviewCount: Math.max(
      first.requiredApprovingReviewCount,
      second.requiredApprovingReviewCount
    ),
    requiresStrictStatusChecks:
      first.requiresStrictStatusChecks || second.requiresStrictStatusChecks
  }
}

type PullRequestRule = Extract<BranchRuleData, { type: 'pull_request' }>

type StatusChecksRule = Extract<
  BranchRuleData,
  { type: 'required_status_checks' }
>

const pullRequestRuleToProtection = ({
  parameters
}: PullRequestRule): BranchProtection => ({
  requireCodeOwnerReview: parameters?.require_code_owner_review ?? false,
  requireConversationResolution:
    parameters?.required_review_thread_resolution ?? false,
  requiredApprovingReviewCount:
    parameters?.required_approving_review_count ?? 0,
  requiresStrictStatusChecks: false
})

const statusChecksRuleToProtection = ({
  parameters
}: StatusChecksRule): BranchProtection => ({
  requireCodeOwnerReview: false,
  requireConversationResolution: false,
  requiredApprovingReviewCount: 0,
  requiresStrictStatusChecks:
    parameters?.strict_required_status_checks_policy ?? false
})

const ruleToProtection = (rule: BranchRuleData): BranchProtection | null => {
  switch (rule.type) {
    case 'pull_request':
      return pullRequestRuleToProtection(rule)
    case 'required_status_checks':
      return statusChecksRuleToProtection(rule)
    default:
      return null
  }
}

export const branchRulesToProtection = (
  rules: readonly BranchRuleData[]
): BranchProtection | null =>
  rules.reduce<BranchProtection | null>(
    (protection, rule) =>
      combineBranchProtection(protection, ruleToProtection(rule)),
    null
  )

async function requestClassicBranchProtection(
  octokit: Octokit,
  owner: string,
  repo: string,
  branch: string
): Promise<BranchProtection | null> {
  try {
    const { data } = await octokit.rest.repos.getBranchProtection({
      branch,
      owner,
      repo
    })

    return toBranchProtection(data)
  } catch (error) {
    if (isNotFoundError(error)) {
      return null
    }

    throw error
  }
}

async function requestBranchRules(
  octokit: Octokit,
  owner: string,
  repo: string,
  branch: string
): Promise<BranchProtection | null> {
  try {
    const rules = await octokit.paginate(octokit.rest.repos.getBranchRules, {
      branch,
      owner,
      per_page: 100,
      repo
    })

    return branchRulesToProtection(rules)
  } catch (error) {
    if (isNotFoundError(error)) {
      return null
    }

    throw error
  }
}

async function requestBranchProtection(
  octokit: Octokit,
  owner: string,
  repo: string,
  branch: string
): Promise<BranchProtection | null> {
  const [classic, rules] = await Promise.all([
    requestClassicBranchProtection(octokit, owner, repo, branch),
    requestBranchRules(octokit, owner, repo, branch)
  ])

  return combineBranchProtection(classic, rules)
}

async function fetchBranchProtection(
  token: string,
  owner: string,
  repo: string,
  branch: string
): Promise<BranchProtection | null> {
  if (!branch) {
    return null
  }

  const cacheKey = `${owner}/${repo}/${branch}`
  const cached = branchProtectionCache.get(cacheKey)

  if (cached !== null) {
    return cached
  }

  const octokit = new Octokit({ auth: token })
  const protection = await requestBranchProtection(octokit, owner, repo, branch)

  branchProtectionCache.set(cacheKey, protection, cacheTtl)

  return protection
}

const approvalDescription = (
  reviewDecision: string | null,
  protection: BranchProtection
): string => {
  if (reviewDecision === 'APPROVED') {
    return 'All required reviews have been provided.'
  }

  if (reviewDecision === 'CHANGES_REQUESTED') {
    return 'A reviewer has requested changes.'
  }

  if (protection.requireCodeOwnerReview) {
    return 'Waiting for an approving review from a code owner.'
  }

  return 'Waiting for required approving reviews.'
}

const approvalLabel = (protection: BranchProtection): string => {
  const count = protection.requiredApprovingReviewCount

  if (count < 1) {
    return 'Code owner review required'
  }

  const reviews =
    count === 1
      ? '1 approving review required'
      : `${count} approving reviews required`

  return protection.requireCodeOwnerReview
    ? `${reviews}, including a code owner`
    : reviews
}

const approvingReviewsRequirement = (
  state: GraphQLMergeState,
  protection: BranchProtection | null
): MergeRequirement | null => {
  if (
    !protection ||
    (protection.requiredApprovingReviewCount < 1 &&
      !protection.requireCodeOwnerReview)
  ) {
    return null
  }

  return {
    description: approvalDescription(state.reviewDecision, protection),
    key: 'approving-reviews',
    label: approvalLabel(protection),
    satisfied: state.reviewDecision === 'APPROVED'
  }
}

const branchUpToDateRequirement = (
  state: GraphQLMergeState,
  protection: BranchProtection | null
): MergeRequirement | null => {
  if (!protection?.requiresStrictStatusChecks) {
    return null
  }

  const behind = state.mergeStateStatus === 'BEHIND'

  return {
    description: behind
      ? 'This branch is behind the base branch.'
      : 'Branch is up to date with the base branch.',
    key: 'branch-up-to-date',
    label: 'Branch is up to date',
    satisfied: !behind
  }
}

const conversationsRequirement = (
  state: GraphQLMergeState,
  protection: BranchProtection | null
): MergeRequirement | null => {
  if (!protection?.requireConversationResolution) {
    return null
  }

  const unresolved = state.unresolvedReviewThreads
  const allResolved = unresolved === 0

  return {
    description: allResolved
      ? 'All conversations have been resolved.'
      : `${unresolved} unresolved ${unresolved === 1 ? 'conversation' : 'conversations'}.`,
    key: 'conversations-resolved',
    label: 'Conversations resolved',
    satisfied: allResolved
  }
}

const draftRequirement = (state: GraphQLMergeState): MergeRequirement => ({
  description: state.isDraft
    ? 'This pull request is still a draft.'
    : 'Pull request is ready for review.',
  key: 'not-draft',
  label: 'Not a draft',
  satisfied: !state.isDraft
})

const mergeConflictsRequirement = (
  state: GraphQLMergeState
): MergeRequirement => {
  const hasConflicts = state.mergeable === 'CONFLICTING'

  return {
    description: hasConflicts
      ? 'This branch has conflicts that must be resolved.'
      : 'No merge conflicts.',
    key: 'no-conflicts',
    label: 'No merge conflicts',
    satisfied: !hasConflicts
  }
}

const requiredChecksRequirement = (
  state: GraphQLMergeState,
  protection: BranchProtection | null
): MergeRequirement | null => {
  const failing =
    state.mergeStateStatus === 'UNSTABLE' || !state.requiredChecksPassing

  if (!failing && !protection?.requiresStrictStatusChecks) {
    return null
  }

  return {
    description: failing
      ? 'Some required status checks have not passed.'
      : 'All required status checks have passed.',
    key: 'required-checks',
    label: 'Required checks passing',
    satisfied: !failing
  }
}

export function buildRequirements(
  state: GraphQLMergeState,
  protection: BranchProtection | null
): MergeRequirement[] {
  const candidates = [
    mergeConflictsRequirement(state),
    draftRequirement(state),
    approvingReviewsRequirement(state, protection),
    requiredChecksRequirement(state, protection),
    conversationsRequirement(state, protection),
    branchUpToDateRequirement(state, protection)
  ]

  return candidates.filter(
    (requirement): requirement is MergeRequirement => requirement !== null
  )
}

export const fetchMergeOptions = (input: {
  readonly pullRequestId: string
  readonly token: string
}) =>
  Effect.gen(function* () {
    const repository = yield* Repository
    const pullRequest = yield* repository.requirePullRequestById(
      input.pullRequestId
    )

    const owner = pullRequest.repositoryOwner
    const repo = pullRequest.repositoryName

    const data = yield* Effect.tryPromise({
      try: () =>
        Promise.all([
          fetchMergeStateGraphQL(
            input.token,
            pullRequest.id,
            pullRequest.number
          ),
          fetchRepoSettings(input.token, owner, repo),
          fetchBranchProtection(
            input.token,
            owner,
            repo,
            pullRequest.baseRefName ?? ''
          )
        ]),
      catch: octokitErrorOf('fetchMergeOptions')
    })

    const [{ automation, state }, repoSettings, protection] = data

    const mergeable =
      state.mergeable === 'MERGEABLE'
        ? true
        : state.mergeable === 'CONFLICTING'
          ? false
          : null

    const mergeableState = state.mergeStateStatus.toLowerCase()
    const requirements = buildRequirements(state, protection)

    return {
      ...automation,
      allowMergeCommit: repoSettings.allowMergeCommit,
      allowRebaseMerge: repoSettings.allowRebaseMerge,
      allowSquashMerge: repoSettings.allowSquashMerge,
      mergeable,
      mergeableState,
      requirements
    }
  })

// @octokit/graphql prefixes every error with this line, which reads badly in a
// toast. The GitHub message after it is the useful part.
const graphQLErrorPrefix = 'Request failed due to following response errors:'

const stripGraphQLErrorPrefix = (message: string): string =>
  message.startsWith(graphQLErrorPrefix)
    ? message
        .slice(graphQLErrorPrefix.length)
        .replace(/^\s*-\s*/, '')
        .trim()
    : message

// Runs one of the auto-merge or merge queue mutations, then returns the fresh
// merge options so the renderer can replace its optimistic copy.
const runMergeAutomationMutation = (input: {
  readonly mutation: string
  readonly operation: string
  readonly pullRequestId: string
  readonly token: string
  readonly variables: Record<string, unknown>
}) =>
  Effect.gen(function* () {
    const repository = yield* Repository

    yield* repository.requirePullRequestById(input.pullRequestId)

    yield* Effect.tryPromise({
      try: () => graphQLClient(input.token)(input.mutation, input.variables),
      catch: octokitErrorOf(input.operation, {
        transform: stripGraphQLErrorPrefix
      })
    })

    return yield* fetchMergeOptions({
      pullRequestId: input.pullRequestId,
      token: input.token
    })
  })

const enableAutoMergeMutation = `
  mutation EnableAutoMerge(
    $pullRequestId: ID!
    $mergeMethod: PullRequestMergeMethod
    $commitHeadline: String
    $commitBody: String
  ) {
    enablePullRequestAutoMerge(
      input: {
        pullRequestId: $pullRequestId
        mergeMethod: $mergeMethod
        commitHeadline: $commitHeadline
        commitBody: $commitBody
      }
    ) {
      clientMutationId
    }
  }
`

const disableAutoMergeMutation = `
  mutation DisableAutoMerge($pullRequestId: ID!) {
    disablePullRequestAutoMerge(input: { pullRequestId: $pullRequestId }) {
      clientMutationId
    }
  }
`

const enqueueMutation = `
  mutation EnqueuePullRequest($pullRequestId: ID!) {
    enqueuePullRequest(input: { pullRequestId: $pullRequestId }) {
      clientMutationId
    }
  }
`

const dequeueMutation = `
  mutation DequeuePullRequest($pullRequestId: ID!) {
    dequeuePullRequest(input: { id: $pullRequestId }) {
      clientMutationId
    }
  }
`

export interface EnableAutoMergeInput {
  readonly commitBody?: string
  readonly commitHeadline?: string
  /** Leave out when the base branch uses a merge queue. */
  readonly mergeMethod?: MergeMethod
  readonly pullRequestId: string
  readonly token: string
}

export const enableAutoMerge = (input: EnableAutoMergeInput) =>
  runMergeAutomationMutation({
    mutation: enableAutoMergeMutation,
    operation: 'enablePullRequestAutoMerge',
    pullRequestId: input.pullRequestId,
    token: input.token,
    variables: {
      commitBody: input.commitBody,
      commitHeadline: input.commitHeadline,
      mergeMethod: input.mergeMethod?.toUpperCase(),
      pullRequestId: input.pullRequestId
    }
  })

export const disableAutoMerge = (input: {
  readonly pullRequestId: string
  readonly token: string
}) =>
  runMergeAutomationMutation({
    mutation: disableAutoMergeMutation,
    operation: 'disablePullRequestAutoMerge',
    pullRequestId: input.pullRequestId,
    token: input.token,
    variables: { pullRequestId: input.pullRequestId }
  })

export const enqueuePullRequest = (input: {
  readonly pullRequestId: string
  readonly token: string
}) =>
  runMergeAutomationMutation({
    mutation: enqueueMutation,
    operation: 'enqueuePullRequest',
    pullRequestId: input.pullRequestId,
    token: input.token,
    variables: { pullRequestId: input.pullRequestId }
  })

export const dequeuePullRequest = (input: {
  readonly pullRequestId: string
  readonly token: string
}) =>
  runMergeAutomationMutation({
    mutation: dequeueMutation,
    operation: 'dequeuePullRequest',
    pullRequestId: input.pullRequestId,
    token: input.token,
    variables: { pullRequestId: input.pullRequestId }
  })

export interface MergePullRequestInput {
  readonly commitMessage?: string
  readonly commitTitle?: string
  /** Delete the head branch once merged, when it lives in the same repo. */
  readonly deleteBranch?: boolean
  readonly mergeMethod: MergeMethod
  readonly owner: string
  readonly pullNumber: number
  readonly pullRequestId: string
  readonly repo: string
  readonly token: string
}

/**
 * Removes a merged pull request's head branch. A branch on a fork belongs to
 * someone else's repository and is left alone. Failing to delete never fails
 * the merge, which has already happened by now.
 */
const deleteMergedBranch = (octokit: Octokit, input: MergePullRequestInput) =>
  Effect.tryPromise({
    try: async () => {
      const { data } = await octokit.rest.pulls.get({
        owner: input.owner,
        pull_number: input.pullNumber,
        repo: input.repo
      })

      if (data.head.repo?.full_name !== data.base.repo.full_name) {
        return
      }

      await octokit.rest.git.deleteRef({
        owner: input.owner,
        ref: `heads/${data.head.ref}`,
        repo: input.repo
      })
    },
    catch: octokitErrorOf('git.deleteRef')
  }).pipe(
    Effect.catchAll((error) =>
      Effect.logWarning('Could not delete the merged branch', error)
    ),
    Effect.withSpan('mergePullRequest.deleteBranch')
  )

const sendMerge = (input: MergePullRequestInput) =>
  Effect.gen(function* () {
    const octokit = new Octokit({ auth: input.token })

    yield* Effect.tryPromise({
      try: () =>
        octokit.rest.pulls.merge({
          merge_method: input.mergeMethod,
          owner: input.owner,
          pull_number: input.pullNumber,
          repo: input.repo,
          ...(input.commitTitle !== undefined && {
            commit_title: input.commitTitle
          }),
          ...(input.commitMessage !== undefined && {
            commit_message: input.commitMessage
          })
        }),
      catch: octokitErrorOf('pulls.merge')
    })

    if (input.deleteBranch) {
      yield* deleteMergedBranch(octokit, input)
    }

    const now = new Date().toISOString()

    return yield* updateStoredPullRequest(
      'mergePullRequest.update',
      input.pullRequestId,
      {
        mergedAt: now,
        state: 'MERGED',
        updatedAt: now
      }
    )
  })

export const mergePullRequest = (input: MergePullRequestInput) =>
  Effect.gen(function* () {
    const repository = yield* Repository

    yield* repository.requirePullRequestById(input.pullRequestId)

    // Tracked so a sync that fetched the pull request before the merge does
    // not store it as open again.
    return yield* trackLocalWrite(
      [localWriteKeys.pullRequest(input.pullRequestId, 'state')],
      sendMerge(input)
    )
  })

export interface UpdateBranchInput {
  readonly expectedHeadSha?: string
  readonly owner: string
  readonly pullNumber: number
  readonly repo: string
  readonly token: string
}

export const updatePullRequestBranch = (input: UpdateBranchInput) =>
  Effect.gen(function* () {
    const octokit = new Octokit({ auth: input.token })

    yield* Effect.tryPromise({
      try: () =>
        octokit.rest.pulls.updateBranch({
          owner: input.owner,
          pull_number: input.pullNumber,
          repo: input.repo,
          ...(input.expectedHeadSha !== undefined && {
            expected_head_sha: input.expectedHeadSha
          })
        }),
      catch: octokitErrorOf('pulls.updateBranch')
    })

    return { success: true } as const
  })

const knownBotIds: Record<string, string> = {
  'copilot-pull-request-reviewer': 'BOT_kgDOCnlnWA'
}

function partitionLogins(logins: string[]): {
  botIds: string[]
  userLogins: string[]
} {
  const botIds: string[] = []
  const userLogins: string[] = []

  for (const login of logins) {
    const botId = knownBotIds[login]

    if (botId) {
      botIds.push(botId)
    } else {
      userLogins.push(login)
    }
  }

  return { botIds, userLogins }
}

interface RequestedReviewer {
  avatarUrl: string
  login: string
}

interface ReviewRequestsResponse {
  node: {
    reviewRequests: {
      nodes: Array<{
        requestedReviewer:
          | { __typename: 'Bot' | 'User'; avatarUrl: string; login: string }
          | { __typename: string }
          | null
      }>
    }
  } | null
}

const reviewerFragment = `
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

interface RequestReviewsMutationResponse {
  requestReviews: {
    pullRequest: {
      reviewRequests: {
        nodes: Array<{
          requestedReviewer:
            | { __typename: 'Bot' | 'User'; avatarUrl: string; login: string }
            | { __typename: string }
            | null
        }>
      }
    }
  }
}

function extractReviewers(
  response: RequestReviewsMutationResponse
): RequestedReviewer[] {
  const nodes = response.requestReviews.pullRequest.reviewRequests.nodes

  return nodes.flatMap((entry) => {
    const reviewer = entry.requestedReviewer

    if (
      !reviewer ||
      (reviewer.__typename !== 'User' && reviewer.__typename !== 'Bot')
    ) {
      return []
    }

    const typed = reviewer as { avatarUrl: string; login: string }

    return [{ avatarUrl: typed.avatarUrl, login: typed.login }]
  })
}

async function fetchRequestedReviewers(
  token: string,
  pullRequestNodeId: string
): Promise<RequestedReviewer[]> {
  const client = graphql.defaults({
    headers: { authorization: `token ${token}` }
  })

  const response = await client<ReviewRequestsResponse>(
    `query GetReviewRequests($id: ID!) {
      node(id: $id) {
        ... on PullRequest {
          reviewRequests(first: 20) {
            nodes {
              requestedReviewer {
                __typename
                ... on User { login avatarUrl }
                ... on Bot { login avatarUrl }
              }
            }
          }
        }
      }
    }`,
    { id: pullRequestNodeId }
  )

  const nodes = response.node?.reviewRequests.nodes ?? []

  return nodes.flatMap((entry) => {
    const reviewer = entry.requestedReviewer

    if (
      !reviewer ||
      (reviewer.__typename !== 'User' && reviewer.__typename !== 'Bot')
    ) {
      return []
    }

    const typed = reviewer as { avatarUrl: string; login: string }

    return [{ avatarUrl: typed.avatarUrl, login: typed.login }]
  })
}

async function requestBotReviewers(
  token: string,
  pullRequestNodeId: string,
  botIds: string[]
): Promise<RequestedReviewer[]> {
  const client = graphql.defaults({
    headers: { authorization: `token ${token}` }
  })

  const response = await client<RequestReviewsMutationResponse>(
    `mutation RequestBotReviewers($pullRequestId: ID!, $botIds: [ID!]) {
      requestReviews(input: {
        pullRequestId: $pullRequestId,
        botIds: $botIds,
        union: true
      }) {
        pullRequest {
          ${reviewerFragment}
        }
      }
    }`,
    { pullRequestId: pullRequestNodeId, botIds }
  )

  return extractReviewers(response)
}

async function removeBotReviewers(
  token: string,
  pullRequestNodeId: string,
  botIdsToRemove: string[]
): Promise<RequestedReviewer[]> {
  const current = await fetchRequestedReviewers(token, pullRequestNodeId)
  const removeSet = new Set(
    botIdsToRemove
      .map((id) =>
        Object.keys(knownBotIds).find((login) => knownBotIds[login] === id)
      )
      .filter((login): login is string => Boolean(login))
  )

  const kept = current.filter((reviewer) => !removeSet.has(reviewer.login))
  const keptUserLogins = kept
    .map((reviewer) => reviewer.login)
    .filter((login) => !knownBotIds[login])
  const keptBotIds = kept
    .map((reviewer) => knownBotIds[reviewer.login])
    .filter((id): id is string => Boolean(id))

  const client = graphql.defaults({
    headers: { authorization: `token ${token}` }
  })

  const response = await client<RequestReviewsMutationResponse>(
    `mutation ReplaceReviewers(
      $pullRequestId: ID!,
      $userLogins: [String!],
      $botIds: [ID!]
    ) {
      requestReviews(input: {
        pullRequestId: $pullRequestId,
        userLogins: $userLogins,
        botIds: $botIds,
        union: false
      }) {
        pullRequest {
          ${reviewerFragment}
        }
      }
    }`,
    {
      botIds: keptBotIds,
      pullRequestId: pullRequestNodeId,
      userLogins: keptUserLogins
    }
  )

  return extractReviewers(response)
}

type RestReviewerMutation = (
  octokit: Octokit,
  params: {
    owner: string
    pull_number: number
    repo: string
    reviewers: string[]
  }
) => Promise<unknown>

export interface ReviewerMutationInput {
  readonly logins: ReadonlyArray<string>
  readonly pullRequestId: string
  readonly token: string
}

const applyReviewerMutation = (
  input: ReviewerMutationInput,
  mode: 'add' | 'remove',
  restMutation: RestReviewerMutation
) =>
  Effect.gen(function* () {
    const repository = yield* Repository
    const database = yield* Database
    const pullRequest = yield* repository.requirePullRequestById(
      input.pullRequestId
    )

    const logins = input.logins.filter((login) => login.length > 0)

    if (logins.length === 0) {
      return yield* Effect.fail(
        new ValidationError({ field: 'logins', message: 'is required' })
      )
    }

    const { botIds, userLogins } = partitionLogins([...logins])
    const octokit = new Octokit({ auth: input.token })

    if (userLogins.length > 0) {
      yield* Effect.tryPromise({
        try: () =>
          restMutation(octokit, {
            owner: pullRequest.repositoryOwner,
            pull_number: pullRequest.number,
            repo: pullRequest.repositoryName,
            reviewers: userLogins
          }),
        catch: octokitErrorOf(`reviewers.${mode}`)
      })
    }

    const updatedReviewers = yield* Effect.tryPromise({
      try: () => {
        if (botIds.length > 0) {
          return mode === 'add'
            ? requestBotReviewers(input.token, pullRequest.id, botIds)
            : removeBotReviewers(input.token, pullRequest.id, botIds)
        }

        return fetchRequestedReviewers(input.token, pullRequest.id)
      },
      catch: (error) => {
        console.error('Failed to refresh reviewers after mutation:', error)

        return new OctokitError({
          message:
            error instanceof Error
              ? error.message
              : 'Failed to refresh reviewers',
          operation: `reviewers.${mode}.refresh`,
          status: 500
        })
      }
    }).pipe(Effect.option)

    // When the refresh fails we don't know the reviewers, so keep the stored
    // list rather than wiping it; the next sync brings it up to date.
    if (Option.isSome(updatedReviewers)) {
      yield* database.use(`reviewers.${mode}.update`, (db) => {
        db.update(pullRequests)
          .set({
            requestedReviewers: JSON.stringify(updatedReviewers.value),
            syncedAt: new Date().toISOString()
          })
          .where(eq(pullRequests.id, input.pullRequestId))
          .run()
      })
    }

    const updated = yield* Effect.promise(() =>
      getPullRequest(input.pullRequestId)
    )

    if (updated) {
      yield* broadcastPullRequestUpdate(input.pullRequestId, updated)
    }

    return updated
  })

// Tracked so a sync that fetched the reviewers before the change does not
// write the old list back.
const trackReviewerWrite = <A, E, R>(
  input: ReviewerMutationInput,
  effect: Effect.Effect<A, E, R>
) =>
  trackLocalWrite(
    [localWriteKeys.pullRequest(input.pullRequestId, 'requestedReviewers')],
    effect
  )

export const addReviewers = (input: ReviewerMutationInput) =>
  trackReviewerWrite(
    input,
    applyReviewerMutation(input, 'add', (octokit, params) =>
      octokit.rest.pulls.requestReviewers(params)
    )
  )

export const removeReviewers = (input: ReviewerMutationInput) =>
  trackReviewerWrite(
    input,
    applyReviewerMutation(input, 'remove', (octokit, params) =>
      octokit.rest.pulls.removeRequestedReviewers(params)
    )
  )

export const syncPullRequestNow = (pullRequestId: string) =>
  Effect.gen(function* () {
    const repository = yield* Repository
    const pullRequest = yield* repository.requirePullRequestById(pullRequestId)

    const result = yield* syncPullRequestDetails({
      owner: pullRequest.repositoryOwner,
      pullNumber: pullRequest.number,
      pullRequestId,
      repositoryName: pullRequest.repositoryName
    })

    yield* broadcastResourceEvents(pullRequestId)

    return result
  })
