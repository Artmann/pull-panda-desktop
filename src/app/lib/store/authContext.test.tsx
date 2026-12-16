/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SignInPage } from '@/app/routes/SignInPage'
import { TooltipProvider } from '@/app/components/ui/tooltip'

import { AuthProvider, useAuth } from './authContext'

const deviceCode = {
  device_code: 'device-1',
  expires_in: 900,
  interval: 5,
  user_code: 'ABCD-1234',
  verification_uri: 'https://github.com/login/device'
}

function renderSignIn(): void {
  render(
    <TooltipProvider>
      <AuthProvider>
        <SignInPage />
      </AuthProvider>
    </TooltipProvider>
  )
}

function stubSignIn(overrides: Record<string, unknown>): void {
  vi.stubGlobal('auth', {
    getUser: vi.fn().mockResolvedValue(null),
    onSessionExpired: () => (): void => undefined,
    openUrl: vi.fn().mockResolvedValue({ success: true }),
    pollForToken: vi.fn().mockReturnValue(new Promise(() => undefined)),
    requestDeviceCode: vi.fn().mockResolvedValue(deviceCode),
    ...overrides
  })
}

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

  it('keeps waiting and shows the address when the browser fails to open', async () => {
    const pollForToken = vi.fn().mockReturnValue(new Promise(() => undefined))

    stubSignIn({
      openUrl: vi.fn().mockRejectedValue(new Error('No browser')),
      pollForToken
    })
    renderSignIn()

    fireEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' })
    )

    expect((await screen.findByRole('alert')).textContent).toContain(
      "We couldn't open your browser."
    )
    expect(screen.getByText('ABCD-1234')).toBeTruthy()
    expect(screen.getByText('Waiting for authorization...')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: 'Copy sign-in address' })
    ).toBeTruthy()
    expect(pollForToken).toHaveBeenCalledWith('device-1', 5)
  })

  it('treats a refused browser open the same as a failure', async () => {
    stubSignIn({ openUrl: vi.fn().mockResolvedValue({ success: false }) })
    renderSignIn()

    fireEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' })
    )

    expect((await screen.findByRole('alert')).textContent).toContain(
      "We couldn't open your browser."
    )
  })

  it('offers a new code when the device code expires', async () => {
    const requestDeviceCode = vi.fn().mockResolvedValue(deviceCode)

    stubSignIn({
      pollForToken: vi
        .fn()
        .mockRejectedValueOnce(
          new Error('Device code expired. Please try again.')
        )
        .mockReturnValue(new Promise(() => undefined)),
      requestDeviceCode
    })
    renderSignIn()

    fireEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' })
    )
    expect(await screen.findByText('Sign-in code expired')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Get a new code' }))

    expect(await screen.findByText('ABCD-1234')).toBeTruthy()
    expect(requestDeviceCode).toHaveBeenCalledTimes(2)
  })
})
