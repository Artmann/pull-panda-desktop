import { Effect } from 'effect'
import type { Octokit, RestEndpointMethodTypes } from '@octokit/rest'

import { MemoryCache } from '../../memory-cache'
import { Repository } from '../../services/repository'
import { graphqlFor, octokitFor } from '../../services/github-client'
import type {
  MergeAutomation,
  MergeMethod,
  MergeQueueEntryState,
  MergeRequirement
} from '../../../types/merge-requirements'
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

const graphQLClient = (token: string) => graphqlFor(token)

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

  const octokit = octokitFor(token)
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

  if (cached !== undefined) {
    return cached
  }

  const octokit = octokitFor(token)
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
