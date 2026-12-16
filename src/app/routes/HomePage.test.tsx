/**
 * @vitest-environment jsdom
 */
import { render, screen } from '@testing-library/react'
import { configureStore } from '@reduxjs/toolkit'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import type { PullRequest } from '@/types/pull-request'

import { createMockPullRequest } from '@/app/pull-requests/__test-helpers__/pull-request-fixtures'
import pullRequestsReducer from '@/app/store/pull-requests-slice'
import syncStatusReducer, {
  type SyncStatusState
} from '@/app/store/sync-status-slice'

import { HomePage } from './HomePage'

vi.mock('@/app/lib/store/authContext', () => ({
  useAuth: vi.fn()
}))

import { useAuth } from '@/app/lib/store/authContext'

const mockUseAuth = vi.mocked(useAuth)

function mockUser(user: { login: string; name: string | null } | null): void {
  mockUseAuth.mockReturnValue({
    status: 'authenticated',
    user: user
      ? { ...user, avatar_url: 'https://example.com/avatar.png' }
      : null,
    userCode: null,
    verificationUri: null,
    error: null,
    isNewSignIn: false,
    browserOpenFailed: false,
    isCodeExpired: false,
    startLogin: vi.fn(),
    logout: vi.fn(),
    openVerificationUrl: vi.fn(),
    clearNewSignIn: vi.fn()
  })
}

function createTestStore(
  pullRequests: PullRequest[] = [],
  listSynced = true,
  syncStatus: SyncStatusState = { kind: 'idle', lastSyncedAt: null }
) {
  return configureStore({
    reducer: {
      pullRequests: pullRequestsReducer,
      syncStatus: syncStatusReducer
    },
    preloadedState: {
      pullRequests: { items: pullRequests, listSynced },
      syncStatus
    }
  })
}

function renderWithProviders(
  ui: React.ReactElement,
  { store = createTestStore() } = {}
) {
  return render(
    <Provider store={store}>
      <MemoryRouter>{ui}</MemoryRouter>
    </Provider>
  )
}

describe('HomePage', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2024-01-15T10:00:00'))

    mockUser({ login: 'johndoe', name: 'John Doe' })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  describe('greeting display', () => {
    it('renders greeting with user name when available', () => {
      renderWithProviders(<HomePage />)

      expect(screen.getByText(/John/)).toBeInTheDocument()
    })

    it('falls back to login when name is null', () => {
      mockUser({ login: 'johndoe', name: null })

      renderWithProviders(<HomePage />)

      expect(screen.getByText(/johndoe/)).toBeInTheDocument()
    })

    it('falls back to "User" when there is no user', () => {
      mockUser(null)

      renderWithProviders(<HomePage />)

      expect(screen.getByText(/User/)).toBeInTheDocument()
    })
  })

  describe('time-based greeting', () => {
    it('shows "Good morning" between 3:00-11:59', () => {
      vi.setSystemTime(new Date('2024-01-15T08:00:00'))

      renderWithProviders(<HomePage />)

      expect(screen.getByText(/Good morning/)).toBeInTheDocument()
    })

    it('shows "Good afternoon" between 12:00-18:00', () => {
      vi.setSystemTime(new Date('2024-01-15T14:00:00'))

      renderWithProviders(<HomePage />)

      expect(screen.getByText(/Good afternoon/)).toBeInTheDocument()
    })

    it('shows "Good evening" between 18:01-2:59', () => {
      vi.setSystemTime(new Date('2024-01-15T20:00:00'))

      renderWithProviders(<HomePage />)

      expect(screen.getByText(/Good evening/)).toBeInTheDocument()
    })

    it('shows "Good evening" at 1:00 AM', () => {
      vi.setSystemTime(new Date('2024-01-15T01:00:00'))

      renderWithProviders(<HomePage />)

      expect(screen.getByText(/Good evening/)).toBeInTheDocument()
    })
  })

  describe('summary', () => {
    it('shows a loading state instead of "nothing open" before the first sync', () => {
      const store = createTestStore([], false, {
        kind: 'syncing',
        lastSyncedAt: null
      })

      renderWithProviders(<HomePage />, { store })

      expect(
        screen.getByText('Loading your pull requests…')
      ).toBeInTheDocument()
      expect(
        screen.queryByText('Nothing open right now. Enjoy the quiet.')
      ).not.toBeInTheDocument()
    })

    it('shows the sync error while the list has never loaded', () => {
      const store = createTestStore([], false, {
        kind: 'error',
        lastSyncedAt: null,
        message: "Can't reach GitHub. Check your internet connection.",
        since: 0
      })

      renderWithProviders(<HomePage />, { store })

      expect(screen.getByRole('alert').textContent).toEqual(
        "Couldn't load your pull requests. Can't reach GitHub. Check your internet connection."
      )
    })

    it('always shows the keyboard hints', () => {
      renderWithProviders(<HomePage />)

      expect(screen.getByText(/to search everything/)).toBeInTheDocument()
      expect(
        screen.getByText(/to open the top pull request/)
      ).toBeInTheDocument()
    })

    it('says so when nothing is open', () => {
      renderWithProviders(<HomePage />)

      expect(
        screen.getByText('Nothing open right now. Enjoy the quiet.')
      ).toBeInTheDocument()
    })

    it('counts reviews waiting on you and your own open pull requests', () => {
      const store = createTestStore([
        createMockPullRequest({
          id: 'pr-1',
          isAuthor: false,
          isReviewer: true
        }),
        createMockPullRequest({
          id: 'pr-2',
          isAuthor: false,
          isReviewer: true
        }),
        createMockPullRequest({ id: 'pr-3', isAuthor: true })
      ])

      renderWithProviders(<HomePage />, { store })

      expect(
        screen.getByRole('group', { name: '2 reviews waiting on you' })
      ).toBeInTheDocument()
      expect(
        screen.getByRole('group', { name: '1 pull request of yours open' })
      ).toBeInTheDocument()
    })

    it('shows both cards when only your own pull requests are open', () => {
      const store = createTestStore([
        createMockPullRequest({ id: 'pr-1', isAuthor: true }),
        createMockPullRequest({ id: 'pr-2', isAuthor: true })
      ])

      renderWithProviders(<HomePage />, { store })

      expect(
        screen.getByRole('group', { name: '0 reviews waiting on you' })
      ).toBeInTheDocument()
      expect(
        screen.getByRole('group', { name: '2 pull requests of yours open' })
      ).toBeInTheDocument()
    })

    it('uses the singular when a single review is waiting on you', () => {
      const store = createTestStore([
        createMockPullRequest({ id: 'pr-1', isAuthor: false, isReviewer: true })
      ])

      renderWithProviders(<HomePage />, { store })

      expect(
        screen.getByRole('group', { name: '1 review waiting on you' })
      ).toBeInTheDocument()
    })

    it('ignores closed and merged pull requests', () => {
      const store = createTestStore([
        createMockPullRequest({ id: 'pr-1', isAuthor: true, state: 'MERGED' }),
        createMockPullRequest({ id: 'pr-2', isAuthor: true, state: 'CLOSED' })
      ])

      renderWithProviders(<HomePage />, { store })

      expect(
        screen.getByText('Nothing open right now. Enjoy the quiet.')
      ).toBeInTheDocument()
    })

    it('shows a loading message before the first sync has started', () => {
      const store = createTestStore([], false)

      renderWithProviders(<HomePage />, { store })

      expect(
        screen.getByText('Loading your pull requests…')
      ).toBeInTheDocument()
    })
  })
})
