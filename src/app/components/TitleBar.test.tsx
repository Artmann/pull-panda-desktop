/**
 * @vitest-environment jsdom
 */
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import { TitleBar } from './TitleBar'

const mockNavigate = vi.fn()
const mockMatch: { current: { params: { id: string } } | null } = {
  current: null
}
const mockPullRequests: {
  id: string
  repositoryName: string
  repositoryOwner: string
}[] = []
const mockLocation: {
  pathname: string
  search: string
  hash: string
  state: unknown
  key: string
} = {
  pathname: '/',
  search: '',
  hash: '',
  state: null,
  key: 'default'
}

const mockNavigationType: { current: 'POP' | 'PUSH' | 'REPLACE' } = {
  current: 'POP'
}

vi.mock('react-router', () => ({
  useLocation: () => mockLocation,
  useMatch: () => mockMatch.current,
  useNavigate: () => mockNavigate,
  useNavigationType: () => mockNavigationType.current
}))

vi.mock('@/app/store/hooks', () => ({
  useAppSelector: (
    selector: (state: {
      pullRequests: { items: typeof mockPullRequests }
    }) => unknown
  ) => selector({ pullRequests: { items: mockPullRequests } })
}))

let visitCount = 0

/** Moves to a history entry the way the router reports it. */
function visit(
  pathname: string,
  index: number,
  navigationType: 'POP' | 'PUSH'
) {
  visitCount += 1
  setHistoryState({ idx: index })
  mockLocation.key = `visit-${visitCount.toString()}`
  mockLocation.pathname = pathname
  mockNavigationType.current = navigationType
}

function setHistoryState(state: { idx: number | null } | undefined) {
  Object.defineProperty(window, 'history', {
    value: { state },
    writable: true,
    configurable: true
  })
}

describe('TitleBar', () => {
  const originalHistoryState = window.history.state
  const originalNavigatorPlatform = navigator.platform

  beforeEach(() => {
    mockNavigate.mockClear()
    mockLocation.key = 'default'
    mockLocation.pathname = '/'
    mockMatch.current = null
    mockNavigationType.current = 'POP'
    mockPullRequests.length = 0

    setHistoryState({ idx: 0 })

    Object.defineProperty(navigator, 'platform', {
      value: 'Win32',
      writable: true
    })

    window.electron = {
      ...window.electron,
      openUrl: vi.fn(),
      windowClose: vi.fn(),
      windowMaximize: vi.fn(),
      windowMinimize: vi.fn()
    }
  })

  afterEach(() => {
    Object.defineProperty(window, 'history', {
      value: { state: originalHistoryState },
      writable: true
    })

    Object.defineProperty(navigator, 'platform', {
      value: originalNavigatorPlatform,
      writable: true
    })
  })

  it('renders the title', () => {
    render(<TitleBar />)

    expect(screen.getByText('Pull Panda')).toBeInTheDocument()
  })

  it('renders the repository of the open pull request as the title', () => {
    mockMatch.current = { params: { id: 'pr-1' } }
    mockPullRequests.push({
      id: 'pr-1',
      repositoryName: 'pull-panda',
      repositoryOwner: 'artmann'
    })

    render(<TitleBar />)

    expect(screen.getByText('artmann/pull-panda')).toBeInTheDocument()
    expect(screen.queryByText('Pull Panda')).toEqual(null)
  })

  it('renders the app name when the open pull request is not loaded', () => {
    mockMatch.current = { params: { id: 'pr-missing' } }

    render(<TitleBar />)

    expect(screen.getByText('Pull Panda')).toBeInTheDocument()
  })

  it('renders navigation buttons', () => {
    render(<TitleBar />)

    const buttons = screen.getAllByRole('button')

    expect(buttons.length).toBeGreaterThanOrEqual(2)
  })

  it('disables back button when at history index 0', () => {
    setHistoryState({ idx: 0 })

    render(<TitleBar />)

    expect(screen.getByTestId('title-bar-back')).toBeDisabled()
  })

  it('enables back button when history index is greater than 0', () => {
    setHistoryState({ idx: 2 })

    render(<TitleBar />)

    expect(screen.getByTestId('title-bar-back')).not.toBeDisabled()
  })

  it('disables forward button when at max history index', () => {
    setHistoryState({ idx: 0 })

    render(<TitleBar />)

    expect(screen.getByTestId('title-bar-forward')).toBeDisabled()
  })

  it('calls navigate(-1) when back button is clicked', () => {
    setHistoryState({ idx: 1 })

    render(<TitleBar />)

    fireEvent.click(screen.getByTestId('title-bar-back'))

    expect(mockNavigate).toHaveBeenCalledWith(-1)
  })

  it('calls navigate(1) when forward button is clicked', () => {
    setHistoryState({ idx: 0 })

    const { rerender } = render(<TitleBar />)

    visit('/pull-requests/1', 1, 'PUSH')
    rerender(<TitleBar />)

    visit('/', 0, 'POP')
    rerender(<TitleBar />)

    fireEvent.click(screen.getByTestId('title-bar-forward'))

    expect(mockNavigate).toHaveBeenCalledWith(1)
  })

  it('tracks max history index across navigations', () => {
    setHistoryState({ idx: 0 })

    const { rerender } = render(<TitleBar />)

    visit('/page1', 1, 'PUSH')
    rerender(<TitleBar />)

    visit('/page2', 2, 'PUSH')
    rerender(<TitleBar />)

    visit('/page1', 1, 'POP')
    rerender(<TitleBar />)

    // Forward button should be enabled since max was 2
    expect(screen.getByTestId('title-bar-forward')).not.toBeDisabled()
  })

  it('disables forward after visiting a new page from an earlier entry', () => {
    setHistoryState({ idx: 0 })

    const { rerender } = render(<TitleBar />)

    visit('/page1', 1, 'PUSH')
    rerender(<TitleBar />)

    visit('/page2', 2, 'PUSH')
    rerender(<TitleBar />)

    visit('/page3', 3, 'PUSH')
    rerender(<TitleBar />)

    visit('/page1', 1, 'POP')
    rerender(<TitleBar />)

    // A new page from here drops /page2 and /page3 from the forward history.
    visit('/settings', 2, 'PUSH')
    rerender(<TitleBar />)

    expect(screen.getByTestId('title-bar-forward')).toBeDisabled()
  })

  it('handles undefined history state gracefully', () => {
    setHistoryState(undefined)

    render(<TitleBar />)

    expect(screen.getByTestId('title-bar-back')).toBeDisabled()
  })

  it('handles null idx in history state gracefully', () => {
    setHistoryState({ idx: null })

    render(<TitleBar />)

    expect(screen.getByTestId('title-bar-back')).toBeDisabled()
  })

  describe('settings toggle', () => {
    it('opens settings when not on the settings page', () => {
      mockLocation.pathname = '/pull-requests/1'

      render(<TitleBar />)

      fireEvent.click(screen.getByRole('button', { name: 'Open settings' }))

      expect(mockNavigate.mock.calls).toEqual([['/settings']])
    })

    it('goes back when clicked on the settings page with history', () => {
      setHistoryState({ idx: 1 })
      mockLocation.pathname = '/settings'

      render(<TitleBar />)

      fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))

      expect(mockNavigate.mock.calls).toEqual([[-1]])
    })

    it('goes home when clicked on the settings page without history', () => {
      setHistoryState({ idx: 0 })
      mockLocation.pathname = '/settings'

      render(<TitleBar />)

      fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))

      expect(mockNavigate.mock.calls).toEqual([['/', { replace: true }]])
    })
  })

  describe('window controls', () => {
    it('renders window control buttons on non-Mac platforms', () => {
      Object.defineProperty(navigator, 'platform', {
        value: 'Win32',
        writable: true
      })

      render(<TitleBar />)

      expect(screen.getByTestId('title-bar-minimize')).toBeInTheDocument()
      expect(screen.getByTestId('title-bar-maximize')).toBeInTheDocument()
      expect(screen.getByTestId('title-bar-close')).toBeInTheDocument()
    })

    it('calls windowMinimize when minimize button is clicked', () => {
      render(<TitleBar />)

      fireEvent.click(screen.getByTestId('title-bar-minimize'))

      expect(window.electron.windowMinimize).toHaveBeenCalled()
    })

    it('calls windowMaximize when maximize button is clicked', () => {
      render(<TitleBar />)

      fireEvent.click(screen.getByTestId('title-bar-maximize'))

      expect(window.electron.windowMaximize).toHaveBeenCalled()
    })

    it('calls windowClose when close button is clicked', () => {
      render(<TitleBar />)

      fireEvent.click(screen.getByTestId('title-bar-close'))

      expect(window.electron.windowClose).toHaveBeenCalled()
    })
  })
})
