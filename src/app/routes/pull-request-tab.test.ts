import { describe, expect, it } from 'vitest'

import { getActiveTab, visitTab } from './pull-request-tab'

describe('getActiveTab', () => {
  it('returns the tab from the URL when it is valid', () => {
    expect(getActiveTab('files')).toEqual('files')
    expect(getActiveTab('tasks')).toEqual('tasks')
  })

  it('falls back to overview when the tab is missing', () => {
    expect(getActiveTab(null)).toEqual('overview')
    expect(getActiveTab('')).toEqual('overview')
  })

  it('falls back to overview when the tab is unknown', () => {
    expect(getActiveTab('commits')).toEqual('overview')
  })
})

describe('visitTab', () => {
  it('remembers each tab visited on a pull request', () => {
    const first = visitTab(
      { pullRequestId: 'pr-1', tabs: [] },
      'pr-1',
      'overview'
    )
    const second = visitTab(first, 'pr-1', 'files')

    expect(second).toEqual({
      pullRequestId: 'pr-1',
      tabs: ['overview', 'files']
    })
  })

  it('returns the same value when the tab was already visited', () => {
    const visited = { pullRequestId: 'pr-1', tabs: ['overview', 'files'] }

    expect(visitTab(visited, 'pr-1', 'overview')).toBe(visited)
  })

  it('starts over on a different pull request', () => {
    expect(
      visitTab(
        { pullRequestId: 'pr-1', tabs: ['overview', 'files'] },
        'pr-2',
        'tasks'
      )
    ).toEqual({ pullRequestId: 'pr-2', tabs: ['tasks'] })
  })
})
