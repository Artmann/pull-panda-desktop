/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { triggerSync } from '@/app/lib/api'

import { OnboardingPage } from './OnboardingPage'

vi.mock('@/app/lib/api', () => ({
  triggerSync: vi.fn()
}))

vi.mock('@/app/lib/store/authContext', () => ({
  useAuth: () => ({ clearNewSignIn })
}))

const clearNewSignIn = vi.fn()

describe('OnboardingPage', () => {
  beforeEach(() => {
    window.electron = {
      ...window.electron,
      onSyncComplete: vi.fn((): (() => void) => () => undefined)
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('goes straight to the pull request list when the first sync cannot start', async () => {
    const failure = new Error('Failed to trigger sync')
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)

    vi.mocked(triggerSync).mockRejectedValue(failure)

    render(
      <MemoryRouter initialEntries={['/onboarding']}>
        <Routes>
          <Route
            element={<OnboardingPage />}
            path="/onboarding"
          />
          <Route
            element={<p>Pull request list</p>}
            path="/"
          />
        </Routes>
      </MemoryRouter>
    )

    await act(async () => {
      await Promise.resolve()
    })

    expect(screen.getByText('Pull request list')).toBeInTheDocument()
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to start the first sync:',
      failure
    )
  })
})
