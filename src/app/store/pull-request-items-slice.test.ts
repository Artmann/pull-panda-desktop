import { describe, expect, it } from 'vitest'

import { createPullRequestItemsSlice } from './pull-request-items-slice'

interface Item {
  id: string
  pullRequestId: string
}

const slice = createPullRequestItemsSlice<Item, 'items'>('items')

describe('createPullRequestItemsSlice', () => {
  it('starts with no items', () => {
    expect(slice.reducer(undefined, { type: 'unknown' })).toEqual({ items: [] })
  })

  it('replaces every item with setAll', () => {
    const state = slice.reducer(
      { items: [{ id: 'old', pullRequestId: 'pr-1' }] },
      slice.actions.setAll([{ id: 'new', pullRequestId: 'pr-2' }])
    )

    expect(state).toEqual({ items: [{ id: 'new', pullRequestId: 'pr-2' }] })
  })

  it('replaces only the items of one pull request with setForPullRequest', () => {
    const state = slice.reducer(
      {
        items: [
          { id: 'a', pullRequestId: 'pr-1' },
          { id: 'b', pullRequestId: 'pr-2' }
        ]
      },
      slice.actions.setForPullRequest({
        items: [{ id: 'c', pullRequestId: 'pr-1' }],
        pullRequestId: 'pr-1'
      })
    )

    expect(state).toEqual({
      items: [
        { id: 'b', pullRequestId: 'pr-2' },
        { id: 'c', pullRequestId: 'pr-1' }
      ]
    })
  })

  it('uses the given name for its action types', () => {
    expect(slice.actions.setAll([]).type).toEqual('items/setAll')
  })
})

describe('setForPullRequest identity', () => {
  interface SyncedItem {
    id: string
    pullRequestId: string
    syncedAt: string
    title: string
  }

  const syncedSlice = createPullRequestItemsSlice<SyncedItem, 'synced'>(
    'synced'
  )

  function synced(id: string, title: string, syncedAt: string): SyncedItem {
    return { id, pullRequestId: 'pr-1', syncedAt, title }
  }

  it('keeps the state object when a sync delivers the same items', () => {
    const state = {
      items: [
        synced('a', 'A', '2026-01-01T00:00:00Z'),
        synced('b', 'B', '2026-01-01T00:00:00Z')
      ]
    }

    const next = syncedSlice.reducer(
      state,
      syncedSlice.actions.setForPullRequest({
        items: [
          synced('a', 'A', '2026-01-02T00:00:00Z'),
          synced('b', 'B', '2026-01-02T00:00:00Z')
        ],
        pullRequestId: 'pr-1'
      })
    )

    expect(next).toBe(state)
    expect(next.items).toBe(state.items)
  })

  it('keeps the unchanged items when one item changes', () => {
    const state = {
      items: [
        synced('a', 'A', '2026-01-01T00:00:00Z'),
        synced('b', 'B', '2026-01-01T00:00:00Z')
      ]
    }

    const next = syncedSlice.reducer(
      state,
      syncedSlice.actions.setForPullRequest({
        items: [
          synced('a', 'A', '2026-01-02T00:00:00Z'),
          synced('b', 'B changed', '2026-01-02T00:00:00Z')
        ],
        pullRequestId: 'pr-1'
      })
    )

    expect(next.items[0]).toBe(state.items[0])
    expect(next.items[1]).toEqual(
      synced('b', 'B changed', '2026-01-02T00:00:00Z')
    )
  })
})
