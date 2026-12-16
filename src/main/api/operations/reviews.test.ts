import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PullRequest, Review } from '../../../database/schema'
import { NotFoundError } from '../../../sync/errors'
import { Database } from '../../../sync/services/database'
import { EtagStore } from '../../../sync/services/etag-store'
import { GitHubGraphQL } from '../../../sync/services/github-graphql'
import { GitHubRest } from '../../../sync/services/github-rest'
import type { UpsertReviewInput } from '../../services/repository'
import { Repository } from '../../services/repository'
import {
  createPullRequestFixture,
  createRepositoryStub
} from './__test-helpers__/fixtures'
import type { CreateReviewResult, OctokitReviewData } from './reviews'
import {
  createPendingReview,
  deletePendingReview,
  getOrSyncPendingReview,
  submitReview,
  toUpsertReviewInput
} from './reviews'

const mocks = vi.hoisted(() => ({
  broadcastPullRequestResourceEvents: vi.fn(),
  createReview: vi.fn(),
  deletePendingReview: vi.fn(),
  getAuthenticated: vi.fn(),
  getReview: vi.fn(),
  graphql: vi.fn(),
  listReviews: vi.fn(),
  submitReview: vi.fn(),
  syncPullRequestDetails: vi.fn()
}))

vi.mock('@octokit/rest', () => ({
  Octokit: class {
    graphql = mocks.graphql
    rest = {
      pulls: {
        createReview: mocks.createReview,
        deletePendingReview: mocks.deletePendingReview,
        getReview: mocks.getReview,
        listReviews: mocks.listReviews,
        submitReview: mocks.submitReview
      },
      users: { getAuthenticated: mocks.getAuthenticated }
    }
  }
}))

vi.mock('../../send-resource-events', () => ({
  broadcastPullRequestResourceEvents: mocks.broadcastPullRequestResourceEvents
}))

vi.mock('../../../sync/operations/sync-pull-request-details', () => ({
  syncPullRequestDetails: mocks.syncPullRequestDetails
}))

interface RepositoryState {
  softDeleteCalls?: string[]
  softDeleteResult?: number
  upsertCalls: Array<{
    pullRequestId: string
    review: UpsertReviewInput
  }>
}

const pullRequestFixture = createPullRequestFixture()

const persistedReviewFixture: Review = {
  authorAvatarUrl: 'https://example.com/octocat.png',
  authorLogin: 'octocat',
  body: null,
  bodyHtml: null,
  deletedAt: null,
  gitHubCreatedAt: null,
  gitHubId: 'PRR_900',
  gitHubNumericId: 900,
  gitHubSubmittedAt: null,
  id: 'rev_1',
  pullRequestId: 'pr_1',
  state: 'PENDING',
  syncedAt: '2026-06-01T00:00:00Z',
  url: null
}

const pendingReviewResponse: OctokitReviewData = {
  body: '',
  body_html: null,
  html_url: null,
  id: 900,
  node_id: 'PRR_900',
  state: 'PENDING',
  submitted_at: null,
  user: { avatar_url: 'https://example.com/octocat.png', login: 'octocat' }
}

// syncPullRequestDetails is mocked, but its real type still requires these
// services, so satisfy the type checker with stubs that die when touched.
const unusedServicesLayer = Layer.mergeAll(
  Layer.succeed(Database, {
    use: () => Effect.die('Database is not used in these tests')
  }),
  Layer.succeed(EtagStore, {
    get: () => Effect.die('EtagStore is not used in these tests'),
    remove: () => Effect.die('EtagStore is not used in these tests'),
    set: () => Effect.die('EtagStore is not used in these tests')
  }),
  Layer.succeed(GitHubGraphQL, {
    query: () => Effect.die('GitHubGraphQL is not used in these tests')
  }),
  Layer.succeed(GitHubRest, {
    request: () => Effect.die('GitHubRest is not used in these tests')
  })
)

const makeRepositoryLayer = (
  state: RepositoryState,
  pullRequest: PullRequest | null = pullRequestFixture
) =>
  Layer.mergeAll(
    Layer.succeed(
      Repository,
      createRepositoryStub(pullRequest, {
        softDeletePendingReviews: ({ pullRequestId }) =>
          Effect.sync(() => {
            state.softDeleteCalls = [
              ...(state.softDeleteCalls ?? []),
              pullRequestId
            ]

            return state.softDeleteResult ?? 0
          }),
        upsertReview: (input) =>
          Effect.sync(() => {
            state.upsertCalls.push(input)

            return persistedReviewFixture
          })
      })
    ),
    unusedServicesLayer
  )

const baseInput = {
  owner: 'octocat',
  pullNumber: 42,
  repo: 'demo',
  token: 'token_123'
}

const expectedUpsertCall: {
  pullRequestId: string
  review: UpsertReviewInput
} = {
  pullRequestId: 'pr_1',
  review: {
    authorAvatarUrl: 'https://example.com/octocat.png',
    authorLogin: 'octocat',
    body: '',
    bodyHtml: null,
    gitHubCreatedAt: null,
    gitHubId: 'PRR_900',
    gitHubNumericId: 900,
    gitHubSubmittedAt: null,
    state: 'PENDING',
    url: null
  }
}

const expectedCreateReviewResult: CreateReviewResult = {
  authorAvatarUrl: 'https://example.com/octocat.png',
  authorLogin: 'octocat',
  body: null,
  gitHubId: 'PRR_900',
  gitHubNumericId: 900,
  id: 'rev_1',
  state: 'PENDING'
}

describe('reviews operations', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.broadcastPullRequestResourceEvents.mockResolvedValue(undefined)
    mocks.syncPullRequestDetails.mockReturnValue(Effect.succeed(undefined))
  })

  describe('createPendingReview', () => {
    it('creates a pending review on GitHub, persists it, and broadcasts events', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.createReview.mockResolvedValue({ data: pendingReviewResponse })

      const result = await Effect.runPromise(
        Effect.provide(
          createPendingReview(baseInput),
          makeRepositoryLayer(state)
        )
      )

      expect(mocks.createReview).toHaveBeenCalledWith({
        owner: 'octocat',
        pull_number: 42,
        repo: 'demo'
      })
      expect(state.upsertCalls).toEqual([expectedUpsertCall])
      expect(mocks.broadcastPullRequestResourceEvents).toHaveBeenCalledWith(
        'pr_1'
      )
      expect(result).toEqual(expectedCreateReviewResult)
    })

    it('reuses the existing pending review when GitHub rejects a duplicate', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.createReview.mockRejectedValue(
        Object.assign(
          new Error('User can only have one pending review per pull request'),
          { status: 422 }
        )
      )
      mocks.getAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
      mocks.listReviews.mockResolvedValue({
        data: [
          { ...pendingReviewResponse, state: 'APPROVED' },
          pendingReviewResponse
        ]
      })

      const result = await Effect.runPromise(
        Effect.provide(
          createPendingReview(baseInput),
          makeRepositoryLayer(state)
        )
      )

      expect(mocks.listReviews).toHaveBeenCalledWith({
        owner: 'octocat',
        pull_number: 42,
        repo: 'demo'
      })
      expect(state.upsertCalls).toEqual([expectedUpsertCall])
      expect(result).toEqual(expectedCreateReviewResult)
    })

    it('fails with a friendly message when the duplicate review cannot be found', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.createReview.mockRejectedValue(
        Object.assign(
          new Error('User can only have one pending review per pull request'),
          { status: 422 }
        )
      )
      mocks.getAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
      mocks.listReviews.mockResolvedValue({ data: [] })

      const error = await Effect.runPromise(
        Effect.flip(
          Effect.provide(
            createPendingReview(baseInput),
            makeRepositoryLayer(state)
          )
        )
      )

      expect({
        message: error.message,
        status: 'status' in error ? error.status : null,
        tag: error._tag
      }).toEqual({
        message: 'You already have a pending review on this pull request',
        status: 422,
        tag: 'OctokitError'
      })
      expect(state.upsertCalls).toEqual([])
    })

    it('classifies other GitHub failures as an OctokitError with their status', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.createReview.mockRejectedValue(
        Object.assign(new Error('Forbidden'), { status: 403 })
      )

      const error = await Effect.runPromise(
        Effect.flip(
          Effect.provide(
            createPendingReview(baseInput),
            makeRepositoryLayer(state)
          )
        )
      )

      expect({
        message: error.message,
        operation: 'operation' in error ? error.operation : null,
        status: 'status' in error ? error.status : null,
        tag: error._tag
      }).toEqual({
        message: 'Forbidden',
        operation: 'pulls.createReview',
        status: 403,
        tag: 'OctokitError'
      })
      expect(mocks.listReviews).not.toHaveBeenCalled()
    })

    it('fails with NotFoundError before calling GitHub when the pull request is unknown', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      const error = await Effect.runPromise(
        Effect.flip(
          Effect.provide(
            createPendingReview(baseInput),
            makeRepositoryLayer(state, null)
          )
        )
      )

      expect(error).toEqual(
        new NotFoundError({
          resourceId: 'octocat/demo#42',
          route: 'repository.requirePullRequestByCoords'
        })
      )
      expect(mocks.createReview).not.toHaveBeenCalled()
    })
  })

  describe('getOrSyncPendingReview', () => {
    it('returns null without persisting when no pending review exists', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.getAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
      mocks.listReviews.mockResolvedValue({
        data: [
          { ...pendingReviewResponse, state: 'APPROVED' },
          {
            ...pendingReviewResponse,
            user: { avatar_url: '', login: 'someone-else' }
          }
        ]
      })

      const result = await Effect.runPromise(
        Effect.provide(
          getOrSyncPendingReview(baseInput),
          makeRepositoryLayer(state)
        )
      )

      expect(result).toEqual(null)
      expect(state.upsertCalls).toEqual([])
      expect(state.softDeleteCalls).toEqual(['pr_1'])
      expect(mocks.broadcastPullRequestResourceEvents).not.toHaveBeenCalled()
    })

    it('broadcasts after cleaning up stale local pending reviews', async () => {
      const state: RepositoryState = { softDeleteResult: 1, upsertCalls: [] }

      mocks.getAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
      mocks.listReviews.mockResolvedValue({ data: [] })

      const result = await Effect.runPromise(
        Effect.provide(
          getOrSyncPendingReview(baseInput),
          makeRepositoryLayer(state)
        )
      )

      expect(result).toEqual(null)
      expect(state.softDeleteCalls).toEqual(['pr_1'])
      expect(mocks.broadcastPullRequestResourceEvents).toHaveBeenCalledWith(
        'pr_1'
      )
    })

    it('persists and returns the pending review owned by the current user', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.getAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
      mocks.listReviews.mockResolvedValue({ data: [pendingReviewResponse] })

      const result = await Effect.runPromise(
        Effect.provide(
          getOrSyncPendingReview(baseInput),
          makeRepositoryLayer(state)
        )
      )

      expect(state.upsertCalls).toEqual([expectedUpsertCall])
      expect(mocks.broadcastPullRequestResourceEvents).toHaveBeenCalledWith(
        'pr_1'
      )
      expect(result).toEqual(expectedCreateReviewResult)
    })

    it('classifies listReviews failures as an OctokitError', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.getAuthenticated.mockResolvedValue({ data: { login: 'octocat' } })
      mocks.listReviews.mockRejectedValue(
        Object.assign(new Error('Server error'), { status: 500 })
      )

      const error = await Effect.runPromise(
        Effect.flip(
          Effect.provide(
            getOrSyncPendingReview(baseInput),
            makeRepositoryLayer(state)
          )
        )
      )

      expect({
        message: error.message,
        operation: 'operation' in error ? error.operation : null,
        status: 'status' in error ? error.status : null,
        tag: error._tag
      }).toEqual({
        message: 'Server error',
        operation: 'pulls.listReviews (pending)',
        status: 500,
        tag: 'OctokitError'
      })
    })
  })

  describe('deletePendingReview', () => {
    const runDelete = (
      state: RepositoryState,
      pullRequest: PullRequest | null = pullRequestFixture
    ) =>
      Effect.runPromise(
        Effect.provide(
          deletePendingReview({ ...baseInput, reviewId: 900 }),
          makeRepositoryLayer(state, pullRequest)
        )
      )

    it('deletes the review on GitHub, cleans up locally, and broadcasts', async () => {
      const state: RepositoryState = { softDeleteResult: 1, upsertCalls: [] }

      mocks.deletePendingReview.mockResolvedValue({})

      const result = await runDelete(state)

      expect(mocks.deletePendingReview).toHaveBeenCalledWith({
        owner: 'octocat',
        pull_number: 42,
        repo: 'demo',
        review_id: 900
      })
      expect(state.softDeleteCalls).toEqual(['pr_1'])
      expect(mocks.broadcastPullRequestResourceEvents).toHaveBeenCalledWith(
        'pr_1'
      )
      expect(result).toEqual({ success: true })
    })

    it('treats a 404 from GitHub as success and still cleans up locally', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.deletePendingReview.mockRejectedValue(
        Object.assign(new Error('Not Found'), { status: 404 })
      )

      const result = await runDelete(state)

      expect(state.softDeleteCalls).toEqual(['pr_1'])
      expect(result).toEqual({ success: true })
    })

    it('skips local clean-up when the pull request is unknown', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.deletePendingReview.mockResolvedValue({})

      const result = await runDelete(state, null)

      expect(state.softDeleteCalls ?? []).toEqual([])
      expect(mocks.broadcastPullRequestResourceEvents).not.toHaveBeenCalled()
      expect(result).toEqual({ success: true })
    })

    it('classifies non-404 delete failures as an OctokitError', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.deletePendingReview.mockRejectedValue(
        Object.assign(new Error('Forbidden'), { status: 403 })
      )

      const error = await Effect.runPromise(
        Effect.flip(
          Effect.provide(
            deletePendingReview({ ...baseInput, reviewId: 900 }),
            makeRepositoryLayer(state)
          )
        )
      )

      expect({
        message: error.message,
        operation: 'operation' in error ? error.operation : null,
        status: 'status' in error ? error.status : null,
        tag: error._tag
      }).toEqual({
        message: 'Forbidden',
        operation: 'pulls.deletePendingReview',
        status: 403,
        tag: 'OctokitError'
      })
      expect(state.softDeleteCalls ?? []).toEqual([])
    })
  })

  describe('submitReview', () => {
    const submitInput = {
      ...baseInput,
      body: 'Ship it',
      event: 'APPROVE' as const,
      reviewId: 900
    }

    it('submits the pending review and triggers a detail sync', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.submitReview.mockResolvedValue({})

      const result = await Effect.runPromise(
        Effect.provide(submitReview(submitInput), makeRepositoryLayer(state))
      )

      expect(mocks.submitReview).toHaveBeenCalledWith({
        body: 'Ship it',
        event: 'APPROVE',
        owner: 'octocat',
        pull_number: 42,
        repo: 'demo',
        review_id: 900
      })
      expect(result).toEqual({ success: true })

      // The review kept its id on GitHub, so the local row must survive for
      // the detail sync to update in place.
      expect(state.softDeleteCalls ?? []).toEqual([])

      await vi.waitFor(() => {
        expect(mocks.syncPullRequestDetails).toHaveBeenCalledWith({
          owner: 'octocat',
          pullNumber: 42,
          pullRequestId: 'pr_1',
          repositoryName: 'demo'
        })
      })
    })

    it('falls back to creating a review when the pending review is gone', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.submitReview.mockRejectedValue(
        Object.assign(new Error('Not Found'), { status: 404 })
      )
      mocks.createReview.mockResolvedValue({})

      const result = await Effect.runPromise(
        Effect.provide(
          submitReview(submitInput),
          makeRepositoryLayer(state, null)
        )
      )

      expect(mocks.createReview).toHaveBeenCalledWith({
        body: 'Ship it',
        event: 'APPROVE',
        owner: 'octocat',
        pull_number: 42,
        repo: 'demo'
      })
      expect(result).toEqual({ success: true })
    })

    it('classifies non-404 submit failures as an OctokitError', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.submitReview.mockRejectedValue(
        Object.assign(new Error('Validation Failed'), { status: 422 })
      )

      const error = await Effect.runPromise(
        Effect.flip(
          Effect.provide(submitReview(submitInput), makeRepositoryLayer(state))
        )
      )

      expect({
        message: error.message,
        operation: 'operation' in error ? error.operation : null,
        status: 'status' in error ? error.status : null,
        tag: error._tag
      }).toEqual({
        message: 'Validation Failed',
        operation: 'pulls.submitReview',
        status: 422,
        tag: 'OctokitError'
      })
      expect(mocks.createReview).not.toHaveBeenCalled()
    })

    const commentInput = {
      ...submitInput,
      comments: [
        {
          body: 'Rename this',
          line: 12,
          path: 'src/index.ts',
          side: 'RIGHT' as const
        },
        {
          body: 'Typo',
          line: 3,
          path: 'README.md',
          side: 'LEFT' as const
        }
      ],
      event: 'REQUEST_CHANGES' as const
    }

    const pendingReviewData = { data: { node_id: 'PRR_900', state: 'PENDING' } }

    const addedThread = (commentId: string) => ({
      addPullRequestReviewThread: {
        thread: { comments: { nodes: [{ id: commentId }] } }
      }
    })

    const graphqlCalls = () =>
      mocks.graphql.mock.calls.map(([query, variables]) => ({
        mutation: String(query).includes('addPullRequestReviewThread')
          ? 'add'
          : 'delete',
        variables
      }))

    it('adds comments to the existing pending review and submits it without deleting anything', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.getReview.mockResolvedValue(pendingReviewData)
      mocks.graphql
        .mockResolvedValueOnce(addedThread('C1'))
        .mockResolvedValueOnce(addedThread('C2'))
      mocks.submitReview.mockResolvedValue({})

      const result = await Effect.runPromise(
        Effect.provide(submitReview(commentInput), makeRepositoryLayer(state))
      )

      expect(graphqlCalls()).toEqual([
        {
          mutation: 'add',
          variables: {
            body: 'Rename this',
            line: 12,
            path: 'src/index.ts',
            pullRequestReviewId: 'PRR_900',
            side: 'RIGHT'
          }
        },
        {
          mutation: 'add',
          variables: {
            body: 'Typo',
            line: 3,
            path: 'README.md',
            pullRequestReviewId: 'PRR_900',
            side: 'LEFT'
          }
        }
      ])
      expect(mocks.submitReview).toHaveBeenCalledWith({
        body: 'Ship it',
        event: 'REQUEST_CHANGES',
        owner: 'octocat',
        pull_number: 42,
        repo: 'demo',
        review_id: 900
      })
      expect(mocks.deletePendingReview).not.toHaveBeenCalled()
      expect(mocks.createReview).not.toHaveBeenCalled()
      expect(state.softDeleteCalls ?? []).toEqual([])
      expect(result).toEqual({ success: true })
    })

    it('publishes a new review with the comments when the pending review is gone', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.getReview.mockRejectedValue(
        Object.assign(new Error('Not Found'), { status: 404 })
      )
      mocks.createReview.mockResolvedValue({})

      const result = await Effect.runPromise(
        Effect.provide(submitReview(commentInput), makeRepositoryLayer(state))
      )

      expect(mocks.createReview).toHaveBeenCalledWith({
        body: 'Ship it',
        comments: [
          {
            body: 'Rename this',
            line: 12,
            path: 'src/index.ts',
            side: 'RIGHT'
          },
          { body: 'Typo', line: 3, path: 'README.md', side: 'LEFT' }
        ],
        event: 'REQUEST_CHANGES',
        owner: 'octocat',
        pull_number: 42,
        repo: 'demo'
      })
      expect(mocks.graphql).not.toHaveBeenCalled()
      expect(mocks.submitReview).not.toHaveBeenCalled()
      expect(state.softDeleteCalls).toEqual(['pr_1'])
      expect(result).toEqual({ success: true })
    })

    it('takes added comments back out and keeps the pending review when a comment fails', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.getReview.mockResolvedValue(pendingReviewData)
      mocks.graphql
        .mockResolvedValueOnce(addedThread('C1'))
        .mockRejectedValueOnce(new Error('Line could not be resolved'))
        .mockResolvedValue({})

      const error = await Effect.runPromise(
        Effect.flip(
          Effect.provide(submitReview(commentInput), makeRepositoryLayer(state))
        )
      )

      expect({ message: error.message, tag: error._tag }).toEqual({
        message: 'Line could not be resolved',
        tag: 'OctokitError'
      })
      expect(graphqlCalls().slice(2)).toEqual([
        { mutation: 'delete', variables: { id: 'C1' } }
      ])
      expect(mocks.submitReview).not.toHaveBeenCalled()
      expect(mocks.deletePendingReview).not.toHaveBeenCalled()
      expect(mocks.createReview).not.toHaveBeenCalled()
    })

    it('takes added comments back out when the submit fails and the review is still pending', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.getReview.mockResolvedValue(pendingReviewData)
      mocks.graphql
        .mockResolvedValueOnce(addedThread('C1'))
        .mockResolvedValueOnce(addedThread('C2'))
        .mockResolvedValue({})
      mocks.submitReview.mockRejectedValue(
        Object.assign(new Error('Server Error'), { status: 500 })
      )

      const error = await Effect.runPromise(
        Effect.flip(
          Effect.provide(submitReview(commentInput), makeRepositoryLayer(state))
        )
      )

      expect({
        message: error.message,
        status: 'status' in error ? error.status : null
      }).toEqual({ message: 'Server Error', status: 500 })
      expect(graphqlCalls().slice(2)).toEqual([
        { mutation: 'delete', variables: { id: 'C1' } },
        { mutation: 'delete', variables: { id: 'C2' } }
      ])
      expect(mocks.createReview).not.toHaveBeenCalled()
    })

    it('keeps the comments when the submit response was lost but the review was published', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.getReview
        .mockResolvedValueOnce(pendingReviewData)
        .mockResolvedValueOnce({
          data: { node_id: 'PRR_900', state: 'CHANGES_REQUESTED' }
        })
      mocks.graphql
        .mockResolvedValueOnce(addedThread('C1'))
        .mockResolvedValueOnce(addedThread('C2'))
      mocks.submitReview.mockRejectedValue(
        Object.assign(new Error('Bad Gateway'), { status: 502 })
      )

      const result = await Effect.runPromise(
        Effect.provide(submitReview(commentInput), makeRepositoryLayer(state))
      )

      expect(graphqlCalls().map(({ mutation }) => mutation)).toEqual([
        'add',
        'add'
      ])
      expect(mocks.createReview).not.toHaveBeenCalled()
      expect(result).toEqual({ success: true })
    })

    it('cleans up the stale local pending review after the 404 fallback', async () => {
      const state: RepositoryState = { upsertCalls: [] }

      mocks.submitReview.mockRejectedValue(
        Object.assign(new Error('Not Found'), { status: 404 })
      )
      mocks.createReview.mockResolvedValue({})

      const result = await Effect.runPromise(
        Effect.provide(submitReview(submitInput), makeRepositoryLayer(state))
      )

      expect(state.softDeleteCalls).toEqual(['pr_1'])
      expect(result).toEqual({ success: true })
    })
  })

  describe('toUpsertReviewInput', () => {
    it('maps a complete review payload', () => {
      expect(
        toUpsertReviewInput({
          body: 'Looks good',
          body_html: '<p>Looks good</p>',
          html_url: 'https://github.com/octocat/demo/pull/42#review-900',
          id: 900,
          node_id: 'PRR_900',
          state: 'APPROVED',
          submitted_at: '2026-06-01T00:00:00Z',
          user: { avatar_url: 'https://example.com/a.png', login: 'octocat' }
        })
      ).toEqual({
        authorAvatarUrl: 'https://example.com/a.png',
        authorLogin: 'octocat',
        body: 'Looks good',
        bodyHtml: '<p>Looks good</p>',
        gitHubCreatedAt: '2026-06-01T00:00:00Z',
        gitHubId: 'PRR_900',
        gitHubNumericId: 900,
        gitHubSubmittedAt: '2026-06-01T00:00:00Z',
        state: 'APPROVED',
        url: 'https://github.com/octocat/demo/pull/42#review-900'
      })
    })

    it('defaults every optional field to null', () => {
      expect(
        toUpsertReviewInput({ id: 900, node_id: 'PRR_900', state: 'PENDING' })
      ).toEqual({
        authorAvatarUrl: null,
        authorLogin: null,
        body: null,
        bodyHtml: null,
        gitHubCreatedAt: null,
        gitHubId: 'PRR_900',
        gitHubNumericId: 900,
        gitHubSubmittedAt: null,
        state: 'PENDING',
        url: null
      })
    })
  })
})
