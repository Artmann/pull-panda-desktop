import { describe, expect, it } from 'vitest'

import { createPullRequest } from '@/app/pull-requests/tasks/__test-helpers__/factories'

import reducer, {
  pullRequestsActions,
  type PullRequestsState
} from './pull-requests-slice'

describe('pullRequestsActions.setItems', () => {
  it('keeps the list when a sync delivers the same pull requests', () => {
    const state: PullRequestsState = {
      items: [
        createPullRequest({ id: 'pr-1', syncedAt: '2026-01-01T00:00:00Z' }),
        createPullRequest({ id: 'pr-2', syncedAt: '2026-01-01T00:00:00Z' })
      ],
      listSynced: true
    }

    const next = reducer(
      state,
      pullRequestsActions.setItems([
        createPullRequest({ id: 'pr-1', syncedAt: '2026-01-02T00:00:00Z' }),
        createPullRequest({ id: 'pr-2', syncedAt: '2026-01-02T00:00:00Z' })
      ])
    )

    expect(next).toBe(state)
  })

  it('keeps the unchanged pull requests when one changes', () => {
    const state: PullRequestsState = {
      items: [
        createPullRequest({ id: 'pr-1' }),
        createPullRequest({ id: 'pr-2' })
      ],
      listSynced: false
    }

    const changed = createPullRequest({ id: 'pr-2', title: 'Renamed' })
    const next = reducer(
      state,
      pullRequestsActions.setItems([createPullRequest({ id: 'pr-1' }), changed])
    )

    expect(next).toEqual({ items: [state.items[0], changed], listSynced: true })
    expect(next.items[0]).toBe(state.items[0])
  })
})

describe('pullRequestsActions.upsertItem', () => {
  it('keeps the state when the pull request is unchanged', () => {
    const state: PullRequestsState = {
      items: [createPullRequest({ id: 'pr-1' })],
      listSynced: true
    }

    expect(
      reducer(
        state,
        pullRequestsActions.upsertItem(
          createPullRequest({ id: 'pr-1', syncedAt: '2030-01-01T00:00:00Z' })
        )
      )
    ).toBe(state)
  })
})
