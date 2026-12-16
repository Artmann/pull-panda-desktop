import { Effect } from 'effect'
import { eq } from 'drizzle-orm'
import type { Octokit } from '@octokit/rest'

import { pullRequests, type NewPullRequest } from '../../../database/schema'
import { getPullRequest, getPullRequestDetails } from '../../bootstrap'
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
import { graphqlFor, octokitFor } from '../../services/github-client'
import type { MergeMethod } from '../../../types/merge-requirements'
import type { PullRequest } from '../../../types/pull-request'
import { OctokitError, ValidationError } from '../errors'
import { octokitErrorOf } from '../octokit-error'

export const broadcastPullRequestUpdate = (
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
    const octokit = octokitFor(input.token)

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

  const client = graphqlFor(input.token)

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
    const octokit = octokitFor(input.token)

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
    const octokit = octokitFor(input.token)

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
