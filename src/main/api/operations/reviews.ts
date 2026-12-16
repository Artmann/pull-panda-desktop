import type { Octokit } from '@octokit/rest'
import { Effect } from 'effect'

import { syncPullRequestDetails } from '../../../sync/operations/sync-pull-request-details'
import { Repository } from '../../services/repository'
import { octokitFor } from '../../services/github-client'
import { broadcastPullRequestResourceEvents } from '../../send-resource-events'
import { octokitErrorOf } from '../octokit-error'

export interface CreateReviewInput {
  readonly owner: string
  readonly pullNumber: number
  readonly repo: string
  readonly token: string
}

export interface CreateReviewResult {
  readonly authorAvatarUrl: string | null
  readonly authorLogin: string | null
  readonly body: string | null
  readonly gitHubId: string
  readonly gitHubNumericId: number
  readonly id: string
  readonly state: string
}

export interface GetPendingReviewInput {
  readonly owner: string
  readonly pullNumber: number
  readonly repo: string
  readonly token: string
}

export interface DeleteReviewInput {
  readonly owner: string
  readonly pullNumber: number
  readonly repo: string
  readonly reviewId: number
  readonly token: string
}

export interface SubmitReviewComment {
  readonly body: string
  readonly line: number
  readonly path: string
  readonly side: 'LEFT' | 'RIGHT'
}

export interface SubmitReviewInput {
  readonly body?: string
  readonly comments?: ReadonlyArray<SubmitReviewComment>
  readonly event: 'APPROVE' | 'COMMENT' | 'REQUEST_CHANGES'
  readonly owner: string
  readonly pullNumber: number
  readonly repo: string
  readonly reviewId: number
  readonly token: string
}

export type OctokitReviewData = {
  body?: string | null
  body_html?: string | null
  html_url?: string | null
  id: number
  node_id: string
  state: string
  submitted_at?: string | null
  user?: { avatar_url?: string; login?: string } | null
}

export const toUpsertReviewInput = (data: OctokitReviewData) => ({
  authorAvatarUrl: data.user?.avatar_url ?? null,
  authorLogin: data.user?.login ?? null,
  body: data.body ?? null,
  bodyHtml: data.body_html ?? null,
  gitHubCreatedAt: data.submitted_at ?? null,
  gitHubId: data.node_id,
  gitHubNumericId: data.id,
  gitHubSubmittedAt: data.submitted_at ?? null,
  state: data.state,
  url: data.html_url ?? null
})

const toCreateReviewResult = (
  persisted: {
    authorAvatarUrl: string | null
    authorLogin: string | null
    body: string | null
    gitHubId: string
    gitHubNumericId: number | null
    id: string
    state: string
  },
  fallbackNumericId: number
): CreateReviewResult => ({
  authorAvatarUrl: persisted.authorAvatarUrl,
  authorLogin: persisted.authorLogin,
  body: persisted.body,
  gitHubId: persisted.gitHubId,
  gitHubNumericId: persisted.gitHubNumericId ?? fallbackNumericId,
  id: persisted.id,
  state: persisted.state
})

const findPendingReviewForCurrentUser = async (
  octokit: Octokit,
  args: {
    readonly owner: string
    readonly pullNumber: number
    readonly repo: string
  }
) => {
  const [{ data: authenticatedUser }, { data: reviews }] = await Promise.all([
    octokit.rest.users.getAuthenticated(),
    octokit.rest.pulls.listReviews({
      owner: args.owner,
      pull_number: args.pullNumber,
      repo: args.repo
    })
  ])

  return (
    reviews.find(
      (review) =>
        review.state === 'PENDING' &&
        review.user?.login === authenticatedUser.login
    ) ?? null
  )
}

const statusOf = (error: unknown): number | undefined =>
  (error as { status?: number }).status

// Deletes the pending review on GitHub, treating "already gone" (404) as
// success so a stale local draft can still be cleaned up afterwards.
const deletePendingReviewIgnoringMissing = async (
  octokit: Octokit,
  args: {
    readonly owner: string
    readonly pullNumber: number
    readonly repo: string
    readonly reviewId: number
  }
) => {
  try {
    await octokit.rest.pulls.deletePendingReview({
      owner: args.owner,
      pull_number: args.pullNumber,
      repo: args.repo,
      review_id: args.reviewId
    })
  } catch (deleteError) {
    if (statusOf(deleteError) !== 404) {
      throw deleteError
    }
  }
}

// PENDING review rows are protected from the regular sync clean-up, so once
// the review stops existing on GitHub the local rows must be removed here or
// they resurface as zombie drafts on the next launch.
const cleanUpStalePendingReviews = (pullRequestId: string) =>
  Effect.gen(function* () {
    const repository = yield* Repository

    const removed = yield* repository.softDeletePendingReviews({
      pullRequestId
    })

    if (removed > 0) {
      yield* Effect.promise(() =>
        broadcastPullRequestResourceEvents(pullRequestId)
      )
    }
  })

// Both pending-review operations start from the same place: the local
// pull-request row behind the route coordinates plus an authenticated client.
const resolveReviewContext = (input: {
  readonly owner: string
  readonly pullNumber: number
  readonly repo: string
  readonly token: string
}) =>
  Effect.gen(function* () {
    const repository = yield* Repository

    const pullRequest = yield* repository.requirePullRequestByCoords({
      number: input.pullNumber,
      owner: input.owner,
      repo: input.repo
    })

    const octokit = octokitFor(input.token)

    return { octokit, pullRequest }
  })

// Persist the GitHub review locally, notify the renderer, and shape the
// response the review routes return.
const persistReviewAndBroadcast = (
  pullRequestId: string,
  data: OctokitReviewData
) =>
  Effect.gen(function* () {
    const repository = yield* Repository

    const persisted = yield* repository.upsertReview({
      pullRequestId,
      review: toUpsertReviewInput(data)
    })

    yield* Effect.promise(() =>
      broadcastPullRequestResourceEvents(pullRequestId)
    )

    return toCreateReviewResult(persisted, data.id)
  })

export const createPendingReview = (input: CreateReviewInput) =>
  Effect.gen(function* () {
    const { octokit, pullRequest } = yield* resolveReviewContext(input)

    const data = yield* Effect.tryPromise({
      try: async () => {
        try {
          const response = await octokit.rest.pulls.createReview({
            owner: input.owner,
            pull_number: input.pullNumber,
            repo: input.repo
          })

          return response.data
        } catch (error) {
          const message = error instanceof Error ? error.message : ''

          if (!message.includes('one pending review per pull request')) {
            throw error
          }

          const existing = await findPendingReviewForCurrentUser(octokit, {
            owner: input.owner,
            pullNumber: input.pullNumber,
            repo: input.repo
          })

          if (!existing) {
            throw error
          }

          return existing
        }
      },
      catch: octokitErrorOf('pulls.createReview', {
        transform: (message) =>
          message.includes('one pending review per pull request')
            ? 'You already have a pending review on this pull request'
            : message
      })
    })

    return yield* persistReviewAndBroadcast(pullRequest.id, data)
  })

export const getOrSyncPendingReview = (input: GetPendingReviewInput) =>
  Effect.gen(function* () {
    const { octokit, pullRequest } = yield* resolveReviewContext(input)

    const existing = yield* Effect.tryPromise({
      try: () =>
        findPendingReviewForCurrentUser(octokit, {
          owner: input.owner,
          pullNumber: input.pullNumber,
          repo: input.repo
        }),
      catch: octokitErrorOf('pulls.listReviews (pending)')
    })

    if (!existing) {
      // GitHub has no pending review for this user, so any local PENDING
      // rows are stale drafts. Clean them up so a zombie draft does not
      // linger in the UI.
      yield* cleanUpStalePendingReviews(pullRequest.id)

      return null
    }

    return yield* persistReviewAndBroadcast(pullRequest.id, existing)
  })

export const deletePendingReview = (input: DeleteReviewInput) =>
  Effect.gen(function* () {
    const repository = yield* Repository
    const octokit = octokitFor(input.token)

    yield* Effect.tryPromise({
      try: () => deletePendingReviewIgnoringMissing(octokit, input),
      catch: octokitErrorOf('pulls.deletePendingReview')
    })

    const pullRequest = yield* repository.findPullRequestByCoords({
      number: input.pullNumber,
      owner: input.owner,
      repo: input.repo
    })

    if (pullRequest) {
      yield* cleanUpStalePendingReviews(pullRequest.id)
    }

    return { success: true } as const
  })

const triggerDetailSync = (input: {
  readonly owner: string
  readonly pullNumber: number
  readonly pullRequestId: string
  readonly repo: string
}) =>
  Effect.forkDaemon(
    Effect.gen(function* () {
      const result = yield* Effect.either(
        syncPullRequestDetails({
          owner: input.owner,
          pullNumber: input.pullNumber,
          pullRequestId: input.pullRequestId,
          repositoryName: input.repo
        })
      )

      if (result._tag === 'Left') {
        console.error(
          `Failed to sync details after review submit for PR ${input.pullRequestId}:`,
          result.left
        )

        return
      }

      yield* Effect.promise(() =>
        broadcastPullRequestResourceEvents(input.pullRequestId)
      )
    })
  )

const addReviewThreadMutation = `
  mutation AddReviewThread(
    $body: String!
    $line: Int!
    $path: String!
    $pullRequestReviewId: ID!
    $side: DiffSide!
  ) {
    addPullRequestReviewThread(
      input: {
        body: $body
        line: $line
        path: $path
        pullRequestReviewId: $pullRequestReviewId
        side: $side
      }
    ) {
      thread {
        comments(first: 1) {
          nodes {
            id
          }
        }
      }
    }
  }
`

const deleteReviewCommentMutation = `
  mutation DeleteReviewComment($id: ID!) {
    deletePullRequestReviewComment(input: { id: $id }) {
      clientMutationId
    }
  }
`

interface AddReviewThreadResponse {
  addPullRequestReviewThread: {
    thread: { comments: { nodes: Array<{ id: string } | null> } } | null
  } | null
}

// The review's state on GitHub, or null when it no longer exists.
const fetchReviewState = async (
  octokit: Octokit,
  input: SubmitReviewInput
): Promise<{ nodeId: string; state: string } | null> => {
  try {
    const { data } = await octokit.rest.pulls.getReview({
      owner: input.owner,
      pull_number: input.pullNumber,
      repo: input.repo,
      review_id: input.reviewId
    })

    return { nodeId: data.node_id, state: data.state }
  } catch (error) {
    if (statusOf(error) === 404) {
      return null
    }

    throw error
  }
}

// Best effort: a comment that can't be removed stays in the pending review,
// where the user can still see and delete it on GitHub.
const removeReviewComments = async (
  octokit: Octokit,
  commentIds: ReadonlyArray<string>
) => {
  await Promise.allSettled(
    commentIds.map((id) => octokit.graphql(deleteReviewCommentMutation, { id }))
  )
}

const addReviewThreads = async (
  octokit: Octokit,
  reviewNodeId: string,
  comments: ReadonlyArray<SubmitReviewComment>
): Promise<string[]> => {
  const addedCommentIds: string[] = []

  try {
    for (const comment of comments) {
      const response = await octokit.graphql<AddReviewThreadResponse>(
        addReviewThreadMutation,
        {
          body: comment.body,
          line: comment.line,
          path: comment.path,
          pullRequestReviewId: reviewNodeId,
          side: comment.side
        }
      )

      const commentId =
        response.addPullRequestReviewThread?.thread?.comments.nodes[0]?.id

      if (commentId) {
        addedCommentIds.push(commentId)
      }
    }
  } catch (error) {
    await removeReviewComments(octokit, addedCommentIds)

    throw error
  }

  return addedCommentIds
}

type SubmitOutcome = 'review-missing' | 'submitted'

// Adds the inline comments to the existing pending review and submits it.
// Nothing is deleted up front, so a failure leaves the user's pending review
// (and any comments they added to it on GitHub) exactly as it was: comments
// added by this call are removed again when the review is still pending.
const submitExistingReview = async (
  octokit: Octokit,
  input: SubmitReviewInput
): Promise<SubmitOutcome> => {
  const comments = input.comments ?? []
  let addedCommentIds: string[] = []

  if (comments.length > 0) {
    const review = await fetchReviewState(octokit, input)

    if (!review) {
      return 'review-missing'
    }

    addedCommentIds = await addReviewThreads(octokit, review.nodeId, comments)
  }

  try {
    await octokit.rest.pulls.submitReview({
      body: input.body ?? '',
      event: input.event,
      owner: input.owner,
      pull_number: input.pullNumber,
      repo: input.repo,
      review_id: input.reviewId
    })

    return 'submitted'
  } catch (submitError) {
    return recoverFromFailedSubmit(octokit, input, addedCommentIds, submitError)
  }
}

// The submit may have gone through even though the response was lost. Only
// take the added comments back out when the review is still pending, so
// published comments are never deleted.
const recoverFromFailedSubmit = async (
  octokit: Octokit,
  input: SubmitReviewInput,
  addedCommentIds: ReadonlyArray<string>,
  submitError: unknown
): Promise<SubmitOutcome> => {
  if (statusOf(submitError) === 404) {
    return 'review-missing'
  }

  if (addedCommentIds.length === 0) {
    throw submitError
  }

  const review = await fetchReviewState(octokit, input).catch((): null => null)

  if (review?.state === 'PENDING') {
    await removeReviewComments(octokit, addedCommentIds)
  } else if (review) {
    return 'submitted'
  }

  throw submitError
}

// Used only when the pending review no longer exists on GitHub, so there is
// nothing left to lose by publishing a fresh review in one request.
const createSubmittedReview = async (
  octokit: Octokit,
  input: SubmitReviewInput
) => {
  const comments = input.comments ?? []

  await octokit.rest.pulls.createReview({
    body: input.body ?? '',
    ...(comments.length > 0
      ? {
          comments: comments.map((comment) => ({
            body: comment.body,
            line: comment.line,
            path: comment.path,
            side: comment.side
          }))
        }
      : {}),
    event: input.event,
    owner: input.owner,
    pull_number: input.pullNumber,
    repo: input.repo
  })
}

export const submitReview = (input: SubmitReviewInput) =>
  Effect.gen(function* () {
    const repository = yield* Repository
    const octokit = octokitFor(input.token)

    // When the pending review is gone from GitHub, the matching local
    // PENDING rows must be removed too — the sync never deletes them.
    const pendingReviewReplaced = yield* Effect.tryPromise({
      try: async () => {
        const outcome = await submitExistingReview(octokit, input)

        if (outcome === 'submitted') {
          return false
        }

        await createSubmittedReview(octokit, input)

        return true
      },
      catch: octokitErrorOf('pulls.submitReview')
    })

    const pullRequest = yield* repository.findPullRequestByCoords({
      number: input.pullNumber,
      owner: input.owner,
      repo: input.repo
    })

    if (pullRequest && pendingReviewReplaced) {
      yield* cleanUpStalePendingReviews(pullRequest.id)
    }

    if (pullRequest) {
      yield* triggerDetailSync({
        owner: input.owner,
        pullNumber: input.pullNumber,
        pullRequestId: pullRequest.id,
        repo: input.repo
      })
    }

    return { success: true } as const
  })
