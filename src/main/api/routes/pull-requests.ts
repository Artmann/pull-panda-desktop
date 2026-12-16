import { Effect } from 'effect'
import { Hono } from 'hono'

import {
  effectHandler,
  jsonBody,
  requireBoolean,
  requireNumber,
  requireString,
  type AppEnv
} from '../effect-handler'
import { ValidationError } from '../errors'
import {
  dequeuePullRequest,
  disableAutoMerge,
  enableAutoMerge,
  enqueuePullRequest
} from '../operations/merge-automation'
import { fetchMergeOptions } from '../operations/merge-requirements'
import {
  addReviewers,
  removeReviewers
} from '../operations/pull-request-reviewers'
import {
  activatePullRequest,
  clearFocusedPullRequest,
  fetchPullRequestDetails,
  mergePullRequest,
  setFocusedPullRequest,
  setPullRequestHidden,
  syncPullRequestNow,
  updatePullRequest,
  updatePullRequestBranch
} from '../operations/pull-requests'
import type { MergeMethod } from '../../../types/merge-requirements'

export const pullRequestsRoute = new Hono<AppEnv>()

pullRequestsRoute.post(
  '/focus/clear',
  effectHandler(() => clearFocusedPullRequest)
)

pullRequestsRoute.post(
  '/:pullRequestId/focus',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      return yield* setFocusedPullRequest(pullRequestId)
    })
  )
)

pullRequestsRoute.post(
  '/:pullRequestId/activate',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      return yield* activatePullRequest(pullRequestId)
    })
  )
)

pullRequestsRoute.post(
  '/:pullRequestId/hidden',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      const raw = yield* jsonBody(context)

      const hidden = yield* requireBoolean(raw.hidden, 'hidden')

      return yield* setPullRequestHidden({ hidden, pullRequestId })
    })
  )
)

pullRequestsRoute.get(
  '/:pullRequestId/details',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      return yield* fetchPullRequestDetails(pullRequestId)
    })
  )
)

pullRequestsRoute.patch(
  '/:pullRequestId',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      const raw = yield* jsonBody(context)

      const owner = yield* requireString(raw.owner, 'owner')
      const repo = yield* requireString(raw.repo, 'repo')
      const pullNumber = yield* requireNumber(raw.pullNumber, 'pullNumber')

      const title = typeof raw.title === 'string' ? raw.title : undefined
      const body = typeof raw.body === 'string' ? raw.body : undefined
      const isDraft = typeof raw.isDraft === 'boolean' ? raw.isDraft : undefined
      const state =
        raw.state === 'closed' || raw.state === 'open' ? raw.state : undefined

      const token = context.get('token')

      return yield* updatePullRequest({
        body,
        isDraft,
        owner,
        pullNumber,
        pullRequestId,
        repo,
        state,
        title,
        token
      })
    })
  )
)

pullRequestsRoute.get(
  '/:pullRequestId/merge-options',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )
      const token = context.get('token')

      return yield* fetchMergeOptions({ pullRequestId, token })
    })
  )
)

const mergeMethods = new Set(['merge', 'rebase', 'squash'])

const isMergeMethod = (value: unknown): value is MergeMethod =>
  typeof value === 'string' && mergeMethods.has(value)

const requireMergeMethod = (
  value: unknown
): Effect.Effect<MergeMethod, ValidationError> =>
  isMergeMethod(value)
    ? Effect.succeed(value)
    : Effect.fail(
        new ValidationError({
          field: 'mergeMethod',
          message: 'must be one of merge, rebase or squash'
        })
      )

pullRequestsRoute.post(
  '/:pullRequestId/merge',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      const raw = yield* jsonBody(context)

      const owner = yield* requireString(raw.owner, 'owner')
      const repo = yield* requireString(raw.repo, 'repo')
      const pullNumber = yield* requireNumber(raw.pullNumber, 'pullNumber')
      const mergeMethod = yield* requireMergeMethod(raw.mergeMethod)
      const commitTitle =
        typeof raw.commitTitle === 'string' ? raw.commitTitle : undefined
      const commitMessage =
        typeof raw.commitMessage === 'string' ? raw.commitMessage : undefined
      const deleteBranch = raw.deleteBranch === true
      const token = context.get('token')

      return yield* mergePullRequest({
        commitMessage,
        commitTitle,
        deleteBranch,
        mergeMethod,
        owner,
        pullNumber,
        pullRequestId,
        repo,
        token
      })
    })
  )
)

const optionalMergeMethod = (value: unknown): MergeMethod | undefined =>
  isMergeMethod(value) ? value : undefined

const optionalString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

pullRequestsRoute.post(
  '/:pullRequestId/auto-merge',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      const raw = yield* jsonBody(context)

      return yield* enableAutoMerge({
        commitBody: optionalString(raw.commitBody),
        commitHeadline: optionalString(raw.commitHeadline),
        mergeMethod: optionalMergeMethod(raw.mergeMethod),
        pullRequestId,
        token: context.get('token')
      })
    })
  )
)

pullRequestsRoute.delete(
  '/:pullRequestId/auto-merge',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      return yield* disableAutoMerge({
        pullRequestId,
        token: context.get('token')
      })
    })
  )
)

pullRequestsRoute.post(
  '/:pullRequestId/merge-queue',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      return yield* enqueuePullRequest({
        pullRequestId,
        token: context.get('token')
      })
    })
  )
)

pullRequestsRoute.delete(
  '/:pullRequestId/merge-queue',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      return yield* dequeuePullRequest({
        pullRequestId,
        token: context.get('token')
      })
    })
  )
)

pullRequestsRoute.post(
  '/:pullRequestId/update-branch',
  effectHandler((context) =>
    Effect.gen(function* () {
      yield* requireString(context.req.param('pullRequestId'), 'pullRequestId')

      const raw = yield* jsonBody(context)

      const owner = yield* requireString(raw.owner, 'owner')
      const repo = yield* requireString(raw.repo, 'repo')
      const pullNumber = yield* requireNumber(raw.pullNumber, 'pullNumber')
      const expectedHeadSha =
        typeof raw.expectedHeadSha === 'string'
          ? raw.expectedHeadSha
          : undefined
      const token = context.get('token')

      return yield* updatePullRequestBranch({
        expectedHeadSha,
        owner,
        pullNumber,
        repo,
        token
      })
    })
  )
)

pullRequestsRoute.post(
  '/:pullRequestId/reviewers',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )
      const raw = yield* jsonBody(context)

      const logins = Array.isArray(raw.logins)
        ? raw.logins.filter(
            (entry): entry is string => typeof entry === 'string'
          )
        : []
      const token = context.get('token')

      return yield* addReviewers({ logins, pullRequestId, token })
    })
  )
)

pullRequestsRoute.delete(
  '/:pullRequestId/reviewers',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )
      const raw = yield* jsonBody(context)

      const logins = Array.isArray(raw.logins)
        ? raw.logins.filter(
            (entry): entry is string => typeof entry === 'string'
          )
        : []
      const token = context.get('token')

      return yield* removeReviewers({ logins, pullRequestId, token })
    })
  )
)

pullRequestsRoute.post(
  '/:pullRequestId/sync',
  effectHandler((context) =>
    Effect.gen(function* () {
      const pullRequestId = yield* requireString(
        context.req.param('pullRequestId'),
        'pullRequestId'
      )

      return yield* syncPullRequestNow(pullRequestId)
    })
  )
)
