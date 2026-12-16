import { describe, expect, it } from 'vitest'

import type { GitHubUser } from '@/types/auth'

import {
  authReducer,
  authView,
  deviceCodeExpiredMessage,
  sessionExpiredNotice,
  type AuthState
} from './auth-state'

const user = { login: 'octocat' } as GitHubUser

const polling: AuthState = {
  browserOpenFailed: false,
  deviceCode: 'device-1',
  expiresAt: 901_000,
  interval: 5,
  status: 'polling',
  userCode: 'ABCD-1234',
  verificationUri: 'https://github.com/login/device'
}

describe('authReducer', () => {
  it('loads the stored user on startup', () => {
    expect(
      authReducer({ status: 'loading' }, { type: 'userLoaded', user })
    ).toEqual({ isNewSignIn: false, status: 'authenticated', user })
    expect(
      authReducer({ status: 'loading' }, { type: 'userLoaded', user: null })
    ).toEqual({ notice: null, status: 'idle' })
  })

  it('ignores a late startup check once sign-in has started', () => {
    expect(
      authReducer({ status: 'requesting' }, { type: 'userLoaded', user: null })
    ).toEqual({ status: 'requesting' })
  })

  it('starts polling with the device code and its expiry time', () => {
    expect(
      authReducer(
        { status: 'requesting' },
        {
          now: 1_000,
          response: {
            device_code: 'device-1',
            expires_in: 900,
            interval: 5,
            user_code: 'ABCD-1234',
            verification_uri: 'https://github.com/login/device'
          },
          type: 'deviceCodeReceived'
        }
      )
    ).toEqual(polling)
  })

  it('keeps polling when the browser fails to open', () => {
    expect(
      authReducer(polling, {
        deviceCode: 'device-1',
        type: 'browserOpenFailed'
      })
    ).toEqual({ ...polling, browserOpenFailed: true })
  })

  it('signs in as a new sign-in', () => {
    expect(
      authReducer(polling, { deviceCode: 'device-1', type: 'signedIn', user })
    ).toEqual({ isNewSignIn: true, status: 'authenticated', user })
  })

  it('ignores results for a device code the user has moved on from', () => {
    expect(
      authReducer(polling, { deviceCode: 'device-0', type: 'signedIn', user })
    ).toEqual(polling)
    expect(
      authReducer(polling, {
        deviceCode: 'device-0',
        message: 'Access denied',
        now: 2_000,
        type: 'pollFailed'
      })
    ).toEqual(polling)
    expect(
      authReducer(
        { notice: null, status: 'idle' },
        { deviceCode: 'device-1', type: 'browserOpenFailed' }
      )
    ).toEqual({ notice: null, status: 'idle' })
  })

  it('reports an expired device code so the user can restart', () => {
    expect(
      authReducer(polling, {
        deviceCode: 'device-1',
        message: 'Device code expired. Please try again.',
        now: 2_000,
        type: 'pollFailed'
      })
    ).toEqual({
      message: deviceCodeExpiredMessage,
      reason: 'expired',
      status: 'error'
    })
    expect(
      authReducer(polling, {
        deviceCode: 'device-1',
        message: 'Timed out',
        now: 901_000,
        type: 'pollFailed'
      })
    ).toEqual({
      message: deviceCodeExpiredMessage,
      reason: 'expired',
      status: 'error'
    })
  })

  it('reports other poll failures as they are', () => {
    expect(
      authReducer(polling, {
        deviceCode: 'device-1',
        message: 'Access denied',
        now: 2_000,
        type: 'pollFailed'
      })
    ).toEqual({ message: 'Access denied', reason: 'failed', status: 'error' })
  })

  it('goes back to sign-in with a notice when the session expires', () => {
    const state = authReducer(
      { isNewSignIn: false, status: 'authenticated', user },
      { type: 'sessionExpired' }
    )

    expect(state).toEqual({ notice: sessionExpiredNotice, status: 'idle' })
    expect(authView(state)).toEqual({
      browserOpenFailed: false,
      error: sessionExpiredNotice,
      isCodeExpired: false,
      isNewSignIn: false,
      status: 'idle',
      user: null,
      userCode: null,
      verificationUri: null
    })
  })

  it('clears the new sign-in flag', () => {
    expect(
      authReducer(
        { isNewSignIn: true, status: 'authenticated', user },
        { type: 'newSignInCleared' }
      )
    ).toEqual({ isNewSignIn: false, status: 'authenticated', user })
  })
})

describe('authView', () => {
  it('exposes the code and address while polling', () => {
    expect(authView({ ...polling, browserOpenFailed: true })).toEqual({
      browserOpenFailed: true,
      error: null,
      isCodeExpired: false,
      isNewSignIn: false,
      status: 'polling',
      user: null,
      userCode: 'ABCD-1234',
      verificationUri: 'https://github.com/login/device'
    })
  })

  it('flags an expired code', () => {
    expect(
      authView({
        message: deviceCodeExpiredMessage,
        reason: 'expired',
        status: 'error'
      })
    ).toEqual({
      browserOpenFailed: false,
      error: deviceCodeExpiredMessage,
      isCodeExpired: true,
      isNewSignIn: false,
      status: 'error',
      user: null,
      userCode: null,
      verificationUri: null
    })
  })
})
