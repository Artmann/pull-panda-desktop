import { configureStore } from '@reduxjs/toolkit'
import { describe, expect, it } from 'vitest'

import { createMockPullRequest } from '@/app/pull-requests/__test-helpers__/pull-request-fixtures'

import { selectFirstSyncError, selectListSyncPhase } from './list-sync-phase'
import pullRequestsReducer, { pullRequestsActions } from './pull-requests-slice'
import syncStatusReducer, { syncStatusActions } from './sync-status-slice'

function createTestStore() {
  return configureStore({
    reducer: {
      pullRequests: pullRequestsReducer,
      syncStatus: syncStatusReducer
    }
  })
}

describe('selectListSyncPhase', () => {
  it('has never synced in a fresh store', () => {
    const store = createTestStore()

    expect(selectListSyncPhase(store.getState())).toEqual('never-synced')
  })

  it('is syncing for the first time while the first sync runs', () => {
    const store = createTestStore()

    store.dispatch(
      syncStatusActions.setStatus({ kind: 'syncing', lastSyncedAt: null })
    )

    expect(selectListSyncPhase(store.getState())).toEqual('syncing-first-time')
  })

  it('is ready once a sync succeeds, even when nothing is open', () => {
    const store = createTestStore()

    store.dispatch(
      syncStatusActions.setStatus({ kind: 'syncing', lastSyncedAt: null })
    )
    store.dispatch(
      syncStatusActions.setStatus({ kind: 'idle', lastSyncedAt: 1000 })
    )

    expect(selectListSyncPhase(store.getState())).toEqual('ready')
  })

  it('is ready once a synced list arrives', () => {
    const store = createTestStore()

    store.dispatch(pullRequestsActions.setItems([createMockPullRequest()]))

    expect(selectListSyncPhase(store.getState())).toEqual('ready')
  })

  it('stays ready while later syncs run', () => {
    const store = createTestStore()

    store.dispatch(
      syncStatusActions.setStatus({ kind: 'idle', lastSyncedAt: 1000 })
    )
    store.dispatch(
      syncStatusActions.setStatus({ kind: 'syncing', lastSyncedAt: null })
    )

    expect(selectListSyncPhase(store.getState())).toEqual('ready')
  })

  it('is not ready on an idle status that has never synced', () => {
    const store = createTestStore()

    store.dispatch(
      syncStatusActions.setStatus({ kind: 'idle', lastSyncedAt: null })
    )

    expect(selectListSyncPhase(store.getState())).toEqual('never-synced')
  })
})

describe('selectFirstSyncError', () => {
  it('returns the error while the list has never loaded', () => {
    const store = createTestStore()

    store.dispatch(
      syncStatusActions.setStatus({
        kind: 'error',
        lastSyncedAt: null,
        message: 'GitHub rate limit reached.',
        since: 1000
      })
    )

    expect(selectFirstSyncError(store.getState())).toEqual(
      'GitHub rate limit reached.'
    )
  })

  it('leaves errors after the first sync to the footer', () => {
    const store = createTestStore()

    store.dispatch(
      syncStatusActions.setStatus({ kind: 'idle', lastSyncedAt: 1000 })
    )
    store.dispatch(
      syncStatusActions.setStatus({
        kind: 'error',
        lastSyncedAt: null,
        message: 'GitHub rate limit reached.',
        since: 2000
      })
    )

    expect(selectFirstSyncError(store.getState())).toEqual(null)
  })
})
