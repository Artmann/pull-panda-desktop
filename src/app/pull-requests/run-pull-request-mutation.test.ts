import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'

import { createStore } from '@/app/store'
import type { PullRequest } from '@/types/pull-request'

import { runPullRequestMutation } from './run-pull-request-mutation'
import { createPullRequest } from './tasks/__test-helpers__/factories'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() }
}))

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function setup(pullRequest: PullRequest) {
  return createStore({
    checks: { items: [] },
    comments: { items: [] },
    commits: { items: [] },
    modifiedFiles: { items: [] },
    pullRequests: { initialized: true, items: [pullRequest] },
    reactions: { items: [] },
    reviews: { items: [] },
    reviewThreads: { items: [] }
  })
}

function deferred() {
  let resolve: (value: PullRequest) => void = () => undefined
  let reject: (error: Error) => void = () => undefined

  const promise = new Promise<PullRequest>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })

  return { promise, reject, resolve }
}

describe('runPullRequestMutation', () => {
  it('keeps a saved description when a title edit made at the same time fails', async () => {
    const original = createPullRequest({ body: 'Old body', title: 'Old title' })
    const store = setup(original)
    const titleRequest = deferred()
    const bodyRequest = deferred()

    runPullRequestMutation({
      changes: { title: 'New title' },
      dispatch: store.dispatch,
      errorMessage: 'Failed to update title',
      pullRequest: original,
      request: () => titleRequest.promise
    })

    runPullRequestMutation({
      changes: { body: 'New body' },
      dispatch: store.dispatch,
      errorMessage: 'Failed to update description',
      pullRequest: original,
      request: () => bodyRequest.promise
    })

    expect(store.getState().pullRequests.items).toEqual([
      { ...original, body: 'New body', title: 'New title' }
    ])

    // The description lands first. Its response was built before the title
    // reached GitHub, so it still carries the old title.
    bodyRequest.resolve({
      ...original,
      body: 'New body',
      bodyHtml: '<p>New body</p>'
    })
    await flush()

    expect(store.getState().pullRequests.items).toEqual([
      {
        ...original,
        body: 'New body',
        bodyHtml: '<p>New body</p>',
        title: 'New title'
      }
    ])

    titleRequest.reject(new Error('Failed to update title'))
    await flush()

    expect(store.getState().pullRequests.items).toEqual([
      {
        ...original,
        body: 'New body',
        bodyHtml: '<p>New body</p>',
        title: 'Old title'
      }
    ])
    expect(toast.error).toHaveBeenCalledWith('Failed to update title')
  })

  it('commits only the changed fields from the response', async () => {
    const original = createPullRequest({ isDraft: true, title: 'Title' })
    const store = setup(original)

    runPullRequestMutation({
      changes: { isDraft: false },
      dispatch: store.dispatch,
      errorMessage: 'Failed to update draft status',
      pullRequest: original,
      request: () =>
        Promise.resolve({ ...original, isDraft: false, title: 'Stale title' })
    })

    await flush()

    expect(store.getState().pullRequests.items).toEqual([
      { ...original, isDraft: false }
    ])
  })

  it('commits the merge time GitHub reports with a state change', async () => {
    const original = createPullRequest({ state: 'OPEN' })
    const store = setup(original)

    runPullRequestMutation({
      changes: { state: 'MERGED' },
      dispatch: store.dispatch,
      errorMessage: 'Failed to merge pull request',
      pullRequest: original,
      request: () =>
        Promise.resolve({
          ...original,
          mergedAt: '2026-02-01T00:00:00Z',
          state: 'MERGED'
        })
    })

    await flush()

    expect(store.getState().pullRequests.items).toEqual([
      { ...original, mergedAt: '2026-02-01T00:00:00Z', state: 'MERGED' }
    ])
  })
})
