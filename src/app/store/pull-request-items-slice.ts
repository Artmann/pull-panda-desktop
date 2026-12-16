import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

import type { PullRequestSnapshot } from '@/types/ipc-events'

import { pullRequestSnapshotReceived } from './pull-request-snapshot-received'
import { baseOf, replaceForPullRequest } from './reuse-unchanged'

export interface PullRequestItemsState<Item> {
  items: Item[]
}

// Builds a slice that holds a flat list of items belonging to pull requests
// (checks, commits, reviews, ...). `setForPullRequest` replaces the items of a
// single pull request while leaving the others untouched, and keeps the state
// as it was when a sync delivers the same items again. `fromSnapshot` picks
// the slice's items out of a synced pull request snapshot.
export function createPullRequestItemsSlice<
  Item extends { id: string; pullRequestId: string },
  Name extends string
>(name: Name, fromSnapshot?: (snapshot: PullRequestSnapshot) => Item[]) {
  const initialState: PullRequestItemsState<Item> = { items: [] }

  function replaceItems(
    state: unknown,
    pullRequestId: string,
    items: Item[]
  ): PullRequestItemsState<Item> {
    const base = baseOf(state) as PullRequestItemsState<Item>
    const next = replaceForPullRequest(base.items, pullRequestId, items)

    return next === base.items ? base : { items: [...next] }
  }

  return createSlice({
    name,
    initialState,
    reducers: {
      setAll(
        _state,
        action: PayloadAction<Item[]>
      ): PullRequestItemsState<Item> {
        return { items: action.payload }
      },

      setForPullRequest(
        state,
        action: PayloadAction<{ items: Item[]; pullRequestId: string }>
      ): PullRequestItemsState<Item> {
        return replaceItems(
          state,
          action.payload.pullRequestId,
          action.payload.items
        )
      }
    },
    extraReducers: (builder) => {
      if (!fromSnapshot) {
        return
      }

      builder.addCase(
        pullRequestSnapshotReceived,
        (state, action): PullRequestItemsState<Item> =>
          replaceItems(
            state,
            action.payload.pullRequestId,
            fromSnapshot(action.payload.snapshot)
          )
      )
    }
  })
}
