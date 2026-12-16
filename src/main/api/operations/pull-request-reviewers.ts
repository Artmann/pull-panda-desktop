import { Effect, Option } from 'effect'
import { eq } from 'drizzle-orm'
import type { Octokit } from '@octokit/rest'

import { pullRequests } from '../../../database/schema'
import { getPullRequest } from '../../bootstrap'
import { Database } from '../../../sync/services/database'
import {
  localWriteKeys,
  trackLocalWrite
} from '../../../sync/shared/local-writes'
import { Repository } from '../../services/repository'
import { graphqlFor, octokitFor } from '../../services/github-client'
import { OctokitError, ValidationError } from '../errors'
import { octokitErrorOf } from '../octokit-error'
import { broadcastPullRequestUpdate } from './pull-requests'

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
  const client = graphqlFor(token)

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
  const client = graphqlFor(token)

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

  const client = graphqlFor(token)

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
    const octokit = octokitFor(input.token)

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
