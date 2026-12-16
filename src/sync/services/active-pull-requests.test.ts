import { describe, expect, it } from 'vitest'

import {
  activePullRequestTtlMs,
  isFinishedState,
  planActiveChecksSync,
  type ActivePullRequest
} from './active-pull-requests'

const now = 10_000_000

const intervals = {
  withRunningChecks: { background: 30_000, foreground: 2000 },
  withoutRunningChecks: { background: 60_000, foreground: 10_000 }
}

const activePullRequest = (
  id: string,
  overrides: Partial<ActivePullRequest> = {}
): [string, ActivePullRequest] => [
  id,
  {
    hasRunningChecks: false,
    id,
    lastSyncedAt: 0,
    lastViewedAt: now,
    ...overrides
  }
]

describe('planActiveChecksSync', () => {
  it('skips the focused pull request because its details sync covers checks', () => {
    const plan = planActiveChecksSync({
      activePullRequests: new Map([
        activePullRequest('PR_focused'),
        activePullRequest('PR_other')
      ]),
      focusedPullRequestId: 'PR_focused',
      intervals,
      isWindowFocused: true,
      now
    })

    expect(plan).toEqual({ dueIds: ['PR_other'], expiredIds: [] })
  })

  it('expires pull requests nobody has viewed for longer than the time-to-live', () => {
    const plan = planActiveChecksSync({
      activePullRequests: new Map([
        activePullRequest('PR_stale', {
          lastViewedAt: now - activePullRequestTtlMs - 1
        }),
        activePullRequest('PR_recent', {
          lastViewedAt: now - activePullRequestTtlMs + 1
        })
      ]),
      focusedPullRequestId: null,
      intervals,
      isWindowFocused: true,
      now
    })

    expect(plan).toEqual({ dueIds: ['PR_recent'], expiredIds: ['PR_stale'] })
  })

  it('keeps the focused pull request even when it was opened long ago', () => {
    const plan = planActiveChecksSync({
      activePullRequests: new Map([
        activePullRequest('PR_focused', { lastViewedAt: 0 })
      ]),
      focusedPullRequestId: 'PR_focused',
      intervals,
      isWindowFocused: true,
      now
    })

    expect(plan).toEqual({ dueIds: [], expiredIds: [] })
  })

  it('waits for the interval that matches the checks and window focus', () => {
    const plan = planActiveChecksSync({
      activePullRequests: new Map([
        activePullRequest('PR_running_due', {
          hasRunningChecks: true,
          lastSyncedAt: now - 30_000
        }),
        activePullRequest('PR_idle_waiting', { lastSyncedAt: now - 30_000 })
      ]),
      focusedPullRequestId: null,
      intervals,
      isWindowFocused: false,
      now
    })

    expect(plan).toEqual({ dueIds: ['PR_running_due'], expiredIds: [] })
  })
})

describe('isFinishedState', () => {
  it('treats merged and closed pull requests as finished', () => {
    expect(['OPEN', 'MERGED', 'CLOSED'].map(isFinishedState)).toEqual([
      false,
      true,
      true
    ])
  })
})
