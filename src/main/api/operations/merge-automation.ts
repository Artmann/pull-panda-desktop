import { Effect } from 'effect'

import { Repository } from '../../services/repository'
import { graphqlFor } from '../../services/github-client'
import type { MergeMethod } from '../../../types/merge-requirements'
import { octokitErrorOf } from '../octokit-error'
import { fetchMergeOptions } from './merge-requirements'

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
      try: () => graphqlFor(input.token)(input.mutation, input.variables),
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
