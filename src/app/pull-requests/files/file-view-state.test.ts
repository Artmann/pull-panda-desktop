import { describe, expect, it } from 'vitest'

import {
  defaultFileViewState,
  fileViewStateKey,
  getFileViewState,
  updateFileViewState
} from './file-view-state'

describe('file view state', () => {
  const key = fileViewStateKey('pr-1', 'src/index.ts')

  it('starts every file expanded, on the shared layout and not yet rendered', () => {
    expect(getFileViewState({}, key)).toEqual({
      collapsed: false,
      layoutOverride: null,
      rendered: false
    })
  })

  it('keeps the rest of a file’s state when one part changes', () => {
    const collapsed = updateFileViewState({}, key, { collapsed: true })
    const split = updateFileViewState(collapsed, key, {
      layoutOverride: 'split'
    })

    expect(split).toEqual({
      [key]: { collapsed: true, layoutOverride: 'split', rendered: false }
    })
  })

  it('returns the same states when nothing changes', () => {
    const states = updateFileViewState({}, key, { rendered: true })

    expect(updateFileViewState(states, key, { rendered: true })).toBe(states)
    expect(updateFileViewState({}, key, defaultFileViewState)).toEqual({})
  })

  it('keeps the same path on different pull requests apart', () => {
    expect(fileViewStateKey('pr-2', 'src/index.ts')).not.toEqual(key)
  })
})
