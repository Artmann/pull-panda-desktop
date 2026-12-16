import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

import { baseOf, replaceForPullRequest } from './reuse-unchanged'

export interface PullRequestItemsState<Item> {
  items: Item[]
}

// Builds a slice that holds a flat list of items belonging to pull requests
// (checks, commits, reviews, ...). `setForPullRequest` replaces the items of a
// single pull request while leaving the others untouched, and keeps the state
// as it was when a sync delivers the same items again.
export function createPullRequestItemsSlice<
  Item extends { id: string; pullRequestId: string },
  Name extends string
>(name: Name) {
  const initialState: PullRequestItemsState<Item> = { items: [] }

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
        const { items, pullRequestId } = action.payload
        const base = baseOf(state) as PullRequestItemsState<Item>
        const next = replaceForPullRequest(base.items, pullRequestId, items)

        return next === base.items ? base : { items: [...next] }
      }
    }
  })
}
