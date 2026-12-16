import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

import type { SyncStatus } from '@/types/sync-status'

import { signedOut } from './signed-out'

// Mirrors the sync status the main process derives. The main process sends
// every change, so this only stores what it receives.
export type SyncStatusState = SyncStatus

// A function, so the slice's state type stays the whole union rather than
// narrowing to the idle variant.
function initialState(): SyncStatusState {
  return { kind: 'idle', lastSyncedAt: null }
}

const syncStatusSlice = createSlice({
  name: 'syncStatus',
  initialState,
  reducers: {
    setStatus: (_state, action: PayloadAction<SyncStatus>) => action.payload
  },
  extraReducers: (builder) => {
    builder.addCase(signedOut, (): SyncStatusState => ({ kind: 'signedOut' }))
  }
})

export const syncStatusActions = syncStatusSlice.actions

export default syncStatusSlice.reducer
