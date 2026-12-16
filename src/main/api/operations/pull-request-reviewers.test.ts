import { eq } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  type InMemoryDatabase,
  makeInMemoryDatabase
} from '../../../database/__test-helpers__/in-memory-database'
import { pullRequests } from '../../../database/schema'
import { Database } from '../../../sync/services/database'
import { Repository } from '../../services/repository'
import {
  createPullRequestFixture,
  createRepositoryStub
} from './__test-helpers__/fixtures'
import { addReviewers } from './pull-request-reviewers'

const mocks = vi.hoisted(() => ({
  broadcastResourceUpdated: vi.fn(),
  getPullRequest: vi.fn(),
  graphql: vi.fn(),
  requestReviewers: vi.fn()
}))

vi.mock('@octokit/graphql', () => ({
  graphql: { defaults: () => mocks.graphql }
}))

vi.mock('@octokit/rest', () => ({
  Octokit: class {
    rest = { pulls: { requestReviewers: mocks.requestReviewers } }
  }
}))

vi.mock('../../bootstrap', () => ({
  getPullRequest: mocks.getPullRequest,
  getPullRequestDetails: vi.fn()
}))

vi.mock('../../send-resource-events', () => ({
  broadcastPullRequestResourceEvents: vi.fn(),
  broadcastResourceUpdated: mocks.broadcastResourceUpdated
}))

const existingReviewers = JSON.stringify([
  { avatarUrl: 'https://example.com/alice.png', login: 'alice' }
])

const pullRequest = createPullRequestFixture({
  requestedReviewers: existingReviewers
})

function runAddReviewers(database: InMemoryDatabase) {
  const layer = Layer.mergeAll(
    Layer.succeed(Database, {
      use: <A>(_operation: string, fn: (db: never) => A) =>
        Effect.sync(() => fn(database as never))
    }),
    Layer.succeed(Repository, createRepositoryStub(pullRequest))
  )

  return Effect.runPromise(
    Effect.provide(
      addReviewers({
        logins: ['bob'],
        pullRequestId: pullRequest.id,
        token: 'token'
      }),
      layer
    )
  )
}

function storedReviewers(database: InMemoryDatabase) {
  return database
    .select({ requestedReviewers: pullRequests.requestedReviewers })
    .from(pullRequests)
    .where(eq(pullRequests.id, pullRequest.id))
    .get()
}

describe('addReviewers', () => {
  let database: InMemoryDatabase

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.getPullRequest.mockResolvedValue(null)
    mocks.requestReviewers.mockResolvedValue({})

    database = await makeInMemoryDatabase()
    database.insert(pullRequests).values(pullRequest).run()
  })

  it('stores the refreshed reviewers after the request succeeds', async () => {
    mocks.graphql.mockResolvedValue({
      node: {
        reviewRequests: {
          nodes: [
            {
              requestedReviewer: {
                __typename: 'User',
                avatarUrl: 'https://example.com/bob.png',
                login: 'bob'
              }
            }
          ]
        }
      }
    })

    await runAddReviewers(database)

    expect(storedReviewers(database)).toEqual({
      requestedReviewers: JSON.stringify([
        { avatarUrl: 'https://example.com/bob.png', login: 'bob' }
      ])
    })
  })

  it('keeps the stored reviewers when refreshing them fails', async () => {
    mocks.graphql.mockRejectedValue(new Error('Bad gateway'))

    await runAddReviewers(database)

    expect(storedReviewers(database)).toEqual({
      requestedReviewers: existingReviewers
    })
  })
})
