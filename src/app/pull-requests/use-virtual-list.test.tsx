/**
 * @vitest-environment jsdom
 */
import { act, render } from '@testing-library/react'
import { type ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useVirtualList } from './use-virtual-list'

let listHidden = false
let listTop = 0
let resizeCallbacks: Array<(entries: unknown[]) => void> = []
let scrollMargins: number[] = []

function List(): ReactElement {
  const { listRef, scrollMargin } = useVirtualList({
    count: 3,
    estimateSize: () => 40
  })

  scrollMargins.push(scrollMargin)

  return (
    <div
      className="list"
      ref={listRef}
    />
  )
}

function renderList(): void {
  render(
    <div className="overflow-auto">
      <List />
    </div>
  )
}

function triggerResize(): void {
  act(() => {
    for (const callback of resizeCallbacks) {
      callback([])
    }
  })
}

describe('useVirtualList', () => {
  beforeEach(() => {
    listHidden = false
    listTop = 0
    resizeCallbacks = []
    scrollMargins = []

    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: (entries: unknown[]) => void) {
          resizeCallbacks.push(callback)
        }

        disconnect(): void {
          return
        }

        observe(): void {
          return
        }

        unobserve(): void {
          return
        }
      }
    )

    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(
      function (this: HTMLElement) {
        return listHidden && this.classList.contains('list')
          ? null
          : document.body
      }
    )

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        const top = this.classList.contains('list') ? listTop : 0

        return new DOMRect(0, top, 100, 100)
      }
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('measures how far down the scroll content the list starts', () => {
    listTop = 120

    renderList()

    expect(scrollMargins.at(-1)).toEqual(120)
  })

  it('keeps the margin while the list is hidden and re-measures once shown', () => {
    listTop = 120

    renderList()

    const rendersBeforeHiding = scrollMargins.length

    // A hidden tab panel has no layout, so the list measures at the top.
    listHidden = true
    listTop = 0
    triggerResize()

    expect(scrollMargins.length).toEqual(rendersBeforeHiding)

    listHidden = false
    listTop = 200
    triggerResize()

    expect(scrollMargins.at(-1)).toEqual(200)
  })
})
