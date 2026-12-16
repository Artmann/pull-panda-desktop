/**
 * @vitest-environment jsdom
 */
import { render, screen, fireEvent, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import {
  setupLazyBrowserTestHarness,
  type LazyBrowserTestHarness
} from '@/app/lib/test-lazy-browser'

import { FileCard, FileCardBody, FileCardHeader } from './FileCard'

import { TooltipProvider } from '@/app/components/ui/tooltip'

function renderFileCard(headerChildren?: React.ReactNode) {
  return render(
    <FileCard>
      <FileCardHeader>{headerChildren}</FileCardHeader>
      <FileCardBody>
        <div data-testid="body-content">Body content</div>
      </FileCardBody>
    </FileCard>,
    { wrapper: TooltipProvider }
  )
}

describe('FileCard', () => {
  it('shows body content by default', () => {
    renderFileCard()

    expect(screen.getByTestId('body-content')).toBeInTheDocument()
  })

  it('collapses when clicking the header', () => {
    renderFileCard()

    fireEvent.click(screen.getByRole('banner'))

    expect(screen.queryByTestId('body-content')).not.toBeInTheDocument()
  })

  it('expands when clicking the header again', () => {
    renderFileCard()
    const header = screen.getByRole('banner')

    fireEvent.click(header)
    fireEvent.click(header)

    expect(screen.getByTestId('body-content')).toBeInTheDocument()
  })

  it('collapses when clicking the chevron button', () => {
    renderFileCard()

    fireEvent.click(screen.getByRole('button'))

    expect(screen.queryByTestId('body-content')).not.toBeInTheDocument()
  })

  it('reports collapsing to its owner when the state is held outside', () => {
    const onCollapsedChange = vi.fn()

    const { rerender } = render(
      <FileCard
        collapsed={false}
        onCollapsedChange={onCollapsedChange}
      >
        <FileCardHeader />
        <FileCardBody>
          <div data-testid="body-content">Body content</div>
        </FileCardBody>
      </FileCard>,
      { wrapper: TooltipProvider }
    )

    fireEvent.click(screen.getByRole('banner'))

    expect(onCollapsedChange.mock.calls).toEqual([[true]])

    rerender(
      <FileCard
        collapsed
        onCollapsedChange={onCollapsedChange}
      >
        <FileCardHeader />
        <FileCardBody>
          <div data-testid="body-content">Body content</div>
        </FileCardBody>
      </FileCard>
    )

    expect(screen.queryByTestId('body-content')).toEqual(null)
  })

  it('does not collapse when clicking a non-chevron button inside the header', () => {
    renderFileCard(<button data-testid="other-button">Action</button>)

    fireEvent.click(screen.getByTestId('other-button'))

    expect(screen.getByTestId('body-content')).toBeInTheDocument()
  })
})

describe('FileCard lazy body rendering', () => {
  let lazyBrowser: LazyBrowserTestHarness

  beforeEach(() => {
    lazyBrowser = setupLazyBrowserTestHarness()
  })

  it('waits for visibility and idle time before rendering lazy body content', async () => {
    render(
      <FileCard>
        <FileCardHeader>file.tsx</FileCardHeader>
        <FileCardBody
          lazy
          fallback={<div data-testid="fallback">file.tsx</div>}
        >
          <div data-testid="body-content">Diff content</div>
        </FileCardBody>
      </FileCard>,
      { wrapper: TooltipProvider }
    )

    expect(screen.getByTestId('fallback')).toBeInTheDocument()
    expect(screen.queryByTestId('body-content')).toEqual(null)

    lazyBrowser.triggerIntersecting()
    await lazyBrowser.flushIdleCallbacks()

    expect(screen.getByTestId('body-content')).toBeInTheDocument()
  })

  it('reports when lazy body content renders', async () => {
    const onRendered = vi.fn()

    render(
      <FileCard>
        <FileCardHeader>file.tsx</FileCardHeader>
        <FileCardBody
          lazy
          onRendered={onRendered}
        >
          <div data-testid="body-content">Diff content</div>
        </FileCardBody>
      </FileCard>,
      { wrapper: TooltipProvider }
    )

    expect(onRendered).not.toHaveBeenCalled()

    lazyBrowser.triggerIntersecting()
    await lazyBrowser.flushIdleCallbacks()

    expect(onRendered).toHaveBeenCalledTimes(1)
  })
})

describe('FileCard scroll adjustment on collapse', () => {
  let rafCallbacks: FrameRequestCallback[]

  beforeEach(() => {
    rafCallbacks = []

    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
      (callback: FrameRequestCallback) => {
        rafCallbacks.push(callback)

        return rafCallbacks.length
      }
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function flushRaf() {
    const callbacks = [...rafCallbacks]
    rafCallbacks = []

    act(() => {
      for (const callback of callbacks) {
        callback(0)
      }
    })
  }

  it('adjusts scroll position when collapsing', () => {
    const scrollContainer = document.createElement('div')
    scrollContainer.className = 'overflow-auto'
    Object.defineProperty(scrollContainer, 'scrollTop', {
      value: 500,
      writable: true
    })
    scrollContainer.getBoundingClientRect = () =>
      ({
        top: 32,
        left: 0,
        right: 800,
        bottom: 600,
        width: 800,
        height: 568
      }) as DOMRect
    document.body.appendChild(scrollContainer)

    render(
      <FileCard>
        <FileCardHeader>file.tsx</FileCardHeader>
        <FileCardBody>
          <div data-testid="body-content">Diff content</div>
        </FileCardBody>
      </FileCard>,
      { container: scrollContainer, wrapper: TooltipProvider }
    )

    const card = scrollContainer.firstElementChild as HTMLElement
    card.getBoundingClientRect = () =>
      ({
        top: -200,
        left: 0,
        right: 800,
        bottom: 108,
        width: 800,
        height: 308
      }) as DOMRect

    fireEvent.click(screen.getByRole('banner'))
    flushRaf()

    expect(scrollContainer.scrollTop).toEqual(500 + (-200 - 32 - 75))

    document.body.removeChild(scrollContainer)
  })

  it('does not adjust scroll position when expanding', () => {
    const scrollContainer = document.createElement('div')
    scrollContainer.className = 'overflow-auto'
    Object.defineProperty(scrollContainer, 'scrollTop', {
      value: 500,
      writable: true
    })
    document.body.appendChild(scrollContainer)

    render(
      <FileCard>
        <FileCardHeader>file.tsx</FileCardHeader>
        <FileCardBody>
          <div data-testid="body-content">Diff content</div>
        </FileCardBody>
      </FileCard>,
      { container: scrollContainer, wrapper: TooltipProvider }
    )

    // Collapse first
    fireEvent.click(screen.getByRole('banner'))
    flushRaf()

    // Reset scrollTop for the expand check
    scrollContainer.scrollTop = 300

    // Expand
    fireEvent.click(screen.getByRole('banner'))
    flushRaf()

    expect(scrollContainer.scrollTop).toEqual(300)

    document.body.removeChild(scrollContainer)
  })

  it('schedules scroll via requestAnimationFrame', () => {
    renderFileCard()

    fireEvent.click(screen.getByRole('banner'))

    expect(window.requestAnimationFrame).toHaveBeenCalledOnce()
  })
})
