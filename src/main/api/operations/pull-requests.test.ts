import { describe, expect, it } from 'vitest'

import { storedPullRequestChanges } from './pull-requests'

describe('storedPullRequestChanges', () => {
  const baseInput = {
    owner: 'octocat',
    pullNumber: 42,
    pullRequestId: 'pr_1',
    repo: 'demo',
    token: 'token'
  }
  const now = '2026-01-01T00:00:00Z'

  it('only includes the fields the input sets', () => {
    expect(
      storedPullRequestChanges(
        { ...baseInput, title: 'New title' },
        'OPEN',
        now
      )
    ).toEqual({ title: 'New title', updatedAt: now })
  })

  it('maps the REST state to the stored state', () => {
    expect([
      storedPullRequestChanges({ ...baseInput, state: 'closed' }, 'OPEN', now),
      storedPullRequestChanges({ ...baseInput, state: 'open' }, 'CLOSED', now)
    ]).toEqual([
      { state: 'CLOSED', updatedAt: now },
      { state: 'OPEN', updatedAt: now }
    ])
  })

  it('includes the body and draft flag when set', () => {
    expect(
      storedPullRequestChanges(
        { ...baseInput, body: 'Body', isDraft: true },
        'OPEN',
        now
      )
    ).toEqual({ body: 'Body', isDraft: true, updatedAt: now })
  })
})
