import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

import type { MergeOptions } from '@/app/lib/api'

export type MergeOptionsEntry =
  | { message: string; status: 'error' }
  | { options: MergeOptions; status: 'ready' }
  | { status: 'loading' }

export interface MergeOptionsState {
  [pullRequestId: string]: MergeOptionsEntry | undefined
}

const initialState: MergeOptionsState = {}

const loadingEntry: MergeOptionsEntry = { status: 'loading' }

const mergeOptionsSlice = createSlice({
  name: 'mergeOptions',
  initialState,
  reducers: {
    // Forgets the options so they are fetched afresh, showing a loading state
    // until they arrive.
    clearForPullRequest(state, action: PayloadAction<string>) {
      state[action.payload] = loadingEntry
    },

    setErrorForPullRequest(
      state,
      action: PayloadAction<{ message: string; pullRequestId: string }>
    ) {
      const { message, pullRequestId } = action.payload

      // A failed refresh keeps the options already on screen; they are a
      // better answer than an error while the next attempt is pending.
      if (state[pullRequestId]?.status === 'ready') {
        return
      }

      state[pullRequestId] = { message, status: 'error' }
    },

    setForPullRequest(
      state,
      action: PayloadAction<{
        options: MergeOptions
        pullRequestId: string
      }>
    ) {
      const { options, pullRequestId } = action.payload

      state[pullRequestId] = { options, status: 'ready' }
    }
  }
})

export const mergeOptionsActions = mergeOptionsSlice.actions
export default mergeOptionsSlice.reducer

interface StateWithMergeOptions {
  mergeOptions: MergeOptionsState
}

// Options that have never been requested read as loading.
export function selectMergeOptionsEntry(
  state: StateWithMergeOptions,
  pullRequestId: string
): MergeOptionsEntry {
  return state.mergeOptions[pullRequestId] ?? loadingEntry
}

export function selectMergeOptions(
  state: StateWithMergeOptions,
  pullRequestId: string
): MergeOptions | null {
  const entry = state.mergeOptions[pullRequestId]

  return entry?.status === 'ready' ? entry.options : null
}
