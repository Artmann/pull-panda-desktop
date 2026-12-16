/**
 * @vitest-environment jsdom
 */
import { render } from '@testing-library/react'
import { useEffect, useRef, type ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  PullRequestNavigationProvider,
  usePullRequestNavigation,
  type PullRequestNavigationApi
} from '@/app/pull-requests/PullRequestNavigationProvider'

import {
  useScrollContainerRegistration,
  useScrollRestoration
} from './use-pull-request-scroll'

let pendingFrames: FrameRequestCallback[] = []
let originalRequestAnimationFrame: typeof window.requestAnimationFrame

function flushFrames(): void {
  const frames = pendingFrames

  pendingFrames = []
  frames.forEach((frame) => frame(0))
}

function FakePullRequestPage(): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const navigation = usePullRequestNavigation()

  useScrollContainerRegistration(containerRef, navigation)
  useScrollRestoration(containerRef, navigation, 'pr-1', 'files')

  return <div ref={containerRef} />
}

function Harness({
  onNavigation,
  showPage
}: {
  onNavigation: (navigation: PullRequestNavigationApi) => void
  showPage: boolean
}): ReactElement {
  const navigation = usePullRequestNavigation()

  useEffect(() => {
    onNavigation(navigation)
  }, [navigation, onNavigation])

  return (
    <div
      className="overflow-auto"
      data-testid="scroll-container"
    >
      {showPage && <FakePullRequestPage />}
    </div>
  )
}

beforeEach(() => {
  pendingFrames = []
  originalRequestAnimationFrame = window.requestAnimationFrame

  window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
    pendingFrames.push(callback)

    return pendingFrames.length
  }) as typeof window.requestAnimationFrame
})

afterEach(() => {
  window.requestAnimationFrame = originalRequestAnimationFrame
})

describe('useScrollRestoration', () => {
  it('stops recording scrolls for the pull request once its page unmounts', () => {
    let navigation: PullRequestNavigationApi | null = null

    const onNavigation = (api: PullRequestNavigationApi) => {
      navigation = api
    }

    const tree = (showPage: boolean) => (
      <MemoryRouter>
        <PullRequestNavigationProvider>
          <Harness
            onNavigation={onNavigation}
            showPage={showPage}
          />
        </PullRequestNavigationProvider>
      </MemoryRouter>
    )

    const { getByTestId, rerender } = render(tree(true))
    const container = getByTestId('scroll-container')

    container.scrollTop = 120
    container.dispatchEvent(new Event('scroll'))
    flushFrames()

    // Leave for a page that shares the scroll container, such as settings.
    rerender(tree(false))

    container.scrollTop = 900
    container.dispatchEvent(new Event('scroll'))
    flushFrames()

    if (!navigation) {
      throw new Error('Navigation API was not captured')
    }

    const api: PullRequestNavigationApi = navigation

    expect(api.getScrollPosition('pr-1', 'files')).toEqual(120)
  })
})
