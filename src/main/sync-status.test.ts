import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
  HttpError,
  NetworkError,
  PermissionError,
  SyncProbeFailedError
} from '../sync/errors'

import {
  createSyncStatusReporter,
  deriveSyncStatus,
  describeSyncFailure,
  initialSyncStatusState,
  reduceSyncStatus,
  type SyncStatusEvent,
  type SyncStatusState
} from './sync-status'

function reduceAll(events: SyncStatusEvent[]): SyncStatusState {
  return events.reduce(reduceSyncStatus, initialSyncStatusState)
}

const transientFailure = (at: number): SyncStatusEvent => ({
  at,
  message: "Can't reach GitHub.",
  transient: true,
  type: 'failed'
})

describe('deriveSyncStatus', () => {
  it('is signed out until a session starts', () => {
    expect(deriveSyncStatus(initialSyncStatusState, 0)).toEqual({
      kind: 'signedOut'
    })
  })

  it('is syncing while a run is in progress', () => {
    const state = reduceAll([{ type: 'signedIn' }, { type: 'started' }])

    expect(deriveSyncStatus(state, 0)).toEqual({
      kind: 'syncing',
      lastSyncedAt: null
    })
  })

  it('is idle with the last sync time after a successful run', () => {
    const state = reduceAll([
      { type: 'signedIn' },
      { type: 'started' },
      { at: 1000, type: 'succeeded' }
    ])

    expect(deriveSyncStatus(state, 2000)).toEqual({
      kind: 'idle',
      lastSyncedAt: 1000
    })
  })

  it('keeps the last sync time while syncing again and after a failure', () => {
    const synced = reduceAll([
      { type: 'signedIn' },
      { at: 1000, type: 'succeeded' },
      { type: 'started' }
    ])

    const failed = reduceSyncStatus(synced, {
      at: 2000,
      message: 'GitHub denied access.',
      transient: false,
      type: 'failed'
    })

    expect({
      failed: deriveSyncStatus(failed, 3000),
      syncing: deriveSyncStatus(synced, 1500)
    }).toEqual({
      failed: {
        kind: 'error',
        lastSyncedAt: 1000,
        message: 'GitHub denied access.',
        since: 2000
      },
      syncing: { kind: 'syncing', lastSyncedAt: 1000 }
    })
  })

  it('ignores transient failures until three happen in a row', () => {
    const twice = reduceAll([
      { type: 'signedIn' },
      transientFailure(1000),
      transientFailure(2000)
    ])

    expect(deriveSyncStatus(twice, 3000)).toEqual({
      kind: 'idle',
      lastSyncedAt: null
    })

    const thrice = reduceSyncStatus(twice, transientFailure(3000))

    expect(deriveSyncStatus(thrice, 3000)).toEqual({
      kind: 'error',
      lastSyncedAt: null,
      message: "Can't reach GitHub.",
      since: 3000
    })
  })

  it('shows a non-transient failure straight away and keeps its start time', () => {
    const state = reduceAll([
      { type: 'signedIn' },
      { at: 1000, message: 'Denied', transient: false, type: 'failed' },
      { type: 'started' },
      { at: 2000, message: 'Denied again', transient: false, type: 'failed' }
    ])

    expect(deriveSyncStatus(state, 3000)).toEqual({
      kind: 'error',
      lastSyncedAt: null,
      message: 'Denied again',
      since: 1000
    })
  })

  it('keeps showing the error while the next run is in progress', () => {
    const state = reduceAll([
      { type: 'signedIn' },
      { at: 1000, message: 'Denied', transient: false, type: 'failed' },
      { type: 'started' }
    ])

    expect(deriveSyncStatus(state, 2000)).toEqual({
      kind: 'error',
      lastSyncedAt: null,
      message: 'Denied',
      since: 1000
    })
  })

  it('clears the error after a successful run', () => {
    const state = reduceAll([
      { type: 'signedIn' },
      { at: 1000, message: 'Denied', transient: false, type: 'failed' },
      { at: 2000, type: 'succeeded' },
      transientFailure(3000)
    ])

    expect(deriveSyncStatus(state, 4000)).toEqual({
      kind: 'idle',
      lastSyncedAt: 2000
    })
  })

  it('shows a rate-limit pause over everything else until it ends', () => {
    const state = reduceAll([
      { type: 'signedIn' },
      { at: 1000, message: 'Denied', transient: false, type: 'failed' },
      { type: 'pauseChanged', until: 5000 }
    ])

    expect(deriveSyncStatus(state, 2000)).toEqual({
      kind: 'backoff',
      reason: 'rate-limit',
      until: 5000
    })
    expect(deriveSyncStatus(state, 6000)).toEqual({
      kind: 'error',
      lastSyncedAt: null,
      message: 'Denied',
      since: 1000
    })
  })

  it('resets everything on sign-out', () => {
    const state = reduceAll([
      { type: 'signedIn' },
      { at: 1000, type: 'succeeded' },
      { type: 'signedOut' }
    ])

    expect(state).toEqual(initialSyncStatusState)
  })

  it('starts a new sign-in without failures reported while signed out', () => {
    const state = reduceAll([
      { type: 'signedIn' },
      transientFailure(1000),
      transientFailure(2000),
      { type: 'signedOut' },
      {
        at: 3000,
        message: 'Sign in to GitHub again.',
        transient: false,
        type: 'failed'
      },
      { type: 'signedIn' }
    ])

    expect(state).toEqual({ ...initialSyncStatusState, signedIn: true })
  })

  it('keeps the current state when told about a sign-in twice', () => {
    const state = reduceAll([
      { type: 'signedIn' },
      transientFailure(1000),
      { type: 'signedIn' }
    ])

    expect(state).toEqual({
      ...initialSyncStatusState,
      consecutiveFailures: 1,
      signedIn: true
    })
  })
})

describe('describeSyncFailure', () => {
  it('treats network errors and server errors as transient', () => {
    expect(
      describeSyncFailure(new NetworkError({ cause: null, route: '/graphql' }))
    ).toEqual({
      message: "Can't reach GitHub. Check your internet connection.",
      transient: true
    })
    expect(
      describeSyncFailure(
        new HttpError({
          message: 'Bad gateway',
          route: '/graphql',
          status: 502
        })
      )
    ).toEqual({
      message: 'GitHub responded with an error (HTTP 502).',
      transient: true
    })
  })

  it('unwraps the cause of a failed probe', () => {
    const error = new SyncProbeFailedError({
      cause: new PermissionError({
        message: 'Resource not accessible by integration',
        route: '/graphql'
      })
    })

    expect(describeSyncFailure(error)).toEqual({
      message: 'GitHub denied access: Resource not accessible by integration',
      transient: false
    })
  })

  it('unwraps the typed error from a runPromise rejection', async () => {
    const rejection = await Effect.runPromise(
      Effect.fail(
        new HttpError({ message: 'Not found', route: '/user', status: 404 })
      )
    ).catch((error: unknown) => error)

    expect(describeSyncFailure(rejection)).toEqual({
      message: 'GitHub responded with an error (HTTP 404).',
      transient: false
    })
  })

  it('treats unknown errors as transient', () => {
    expect(describeSyncFailure(new Error('Boom'))).toEqual({
      message: 'Boom',
      transient: true
    })
    expect(describeSyncFailure('nope')).toEqual({
      message: 'Sync failed.',
      transient: true
    })
  })
})

describe('createSyncStatusReporter', () => {
  it('sends status changes and the outcome of every run', () => {
    const send = vi.fn()
    const report = createSyncStatusReporter(send, () => 0)

    report({ type: 'signedIn' })
    report({ type: 'started' })
    report({ type: 'started' })
    report({ type: 'pauseChanged', until: null })
    report({ at: 100, type: 'succeeded' })
    report({ at: 100, type: 'succeeded' })

    expect(send.mock.calls).toEqual([
      [{ kind: 'idle', lastSyncedAt: null }],
      [{ kind: 'syncing', lastSyncedAt: null }],
      [{ kind: 'idle', lastSyncedAt: 100 }],
      [{ kind: 'idle', lastSyncedAt: 100 }]
    ])
  })
})
