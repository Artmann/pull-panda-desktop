/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AuthProvider, useAuth } from './authContext'

function AuthStatus() {
  const { error, status, user } = useAuth()

  return (
    <div>
      {status}|{user?.login ?? 'nobody'}|{error ?? 'no error'}
    </div>
  )
}

describe('AuthProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('goes back to sign-in when the main process reports an expired session', async () => {
    let expireSession = (): void => undefined
    const unsubscribe = vi.fn()

    vi.stubGlobal('auth', {
      getUser: vi.fn().mockResolvedValue({ login: 'octocat' }),
      onSessionExpired: (callback: () => void) => {
        expireSession = callback

        return unsubscribe
      }
    })

    const { unmount } = render(
      <AuthProvider>
        <AuthStatus />
      </AuthProvider>
    )

    expect(
      await screen.findByText('authenticated|octocat|no error')
    ).toBeTruthy()

    act(() => {
      expireSession()
    })

    expect(
      screen.getByText(
        'idle|nobody|Your GitHub session has expired. Sign in again to continue.'
      )
    ).toBeTruthy()

    unmount()

    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })
})
