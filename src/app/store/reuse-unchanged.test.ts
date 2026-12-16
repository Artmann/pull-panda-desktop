import { describe, expect, it } from 'vitest'

import {
  isSameRecord,
  replaceForPullRequest,
  reuseUnchanged
} from './reuse-unchanged'

interface Item {
  id: string
  pullRequestId: string
  syncedAt: string
  title: string
}

function item(id: string, title = id, pullRequestId = 'pr-1'): Item {
  return { id, pullRequestId, syncedAt: '2026-01-01T00:00:00Z', title }
}

describe('isSameRecord', () => {
  it('ignores a fresh sync time', () => {
    expect(
      isSameRecord(item('a'), {
        ...item('a'),
        syncedAt: '2026-02-01T00:00:00Z'
      })
    ).toEqual(true)
  })

  it('notices any other change, including nested ones', () => {
    expect(isSameRecord(item('a'), item('a', 'changed'))).toEqual(false)
    expect(isSameRecord({ labels: [{ name: 'a' }] }, { labels: [] })).toEqual(
      false
    )
  })
})

describe('reuseUnchanged', () => {
  it('returns the previous list when the incoming one is equal', () => {
    const previous = [item('a'), item('b')]

    expect(reuseUnchanged(previous, [item('a'), item('b')])).toBe(previous)
  })

  it('keeps unchanged objects when one item changes', () => {
    const previous = [item('a'), item('b')]
    const next = reuseUnchanged(previous, [item('a'), item('b', 'changed')])

    expect(next).not.toBe(previous)
    expect(next[0]).toBe(previous[0])
    expect(next[1]).toEqual(item('b', 'changed'))
  })

  it('treats a reorder or removal as a change', () => {
    const previous = [item('a'), item('b')]

    expect(reuseUnchanged(previous, [item('b'), item('a')])).toEqual([
      item('b'),
      item('a')
    ])
    expect(reuseUnchanged(previous, [item('a')])).toEqual([item('a')])
  })
})

describe('replaceForPullRequest', () => {
  it('returns the same list when the pull request items are unchanged', () => {
    const items = [item('a'), item('b', 'b', 'pr-2')]

    expect(replaceForPullRequest(items, 'pr-1', [item('a')])).toBe(items)
  })

  it('keeps other pull requests untouched when one changes', () => {
    const items = [item('a'), item('b', 'b', 'pr-2')]
    const next = replaceForPullRequest(items, 'pr-1', [item('a', 'changed')])

    expect(next).toEqual([item('b', 'b', 'pr-2'), item('a', 'changed')])
    expect(next[0]).toBe(items[1])
  })
})
