import type { AuthStatus, DeviceCodeResponse, GitHubUser } from '@/types/auth'

export interface DeviceCodeSession {
  deviceCode: string
  expiresAt: number
  interval: number
  userCode: string
  verificationUri: string
}

// The sign-in flow as one value, so impossible combinations (polling without
// a device code, an error alongside a user) can't be represented.
export type AuthState =
  | { status: 'authenticated'; isNewSignIn: boolean; user: GitHubUser }
  | { status: 'error'; message: string; reason: 'expired' | 'failed' }
  | { status: 'idle'; notice: string | null }
  | { status: 'loading' }
  // `browserOpenFailed` keeps the flow going when the browser could not be
  // opened: the code is still valid, so the user can open the URL by hand.
  | ({ status: 'polling'; browserOpenFailed: boolean } & DeviceCodeSession)
  | { status: 'requesting' }

export type AuthAction =
  | { type: 'browserOpenFailed'; deviceCode: string }
  | { type: 'deviceCodeReceived'; now: number; response: DeviceCodeResponse }
  | { type: 'deviceCodeRequestFailed'; message: string }
  | { type: 'loginStarted' }
  | { type: 'loggedOut' }
  | { type: 'newSignInCleared' }
  | { type: 'pollFailed'; deviceCode: string; message: string; now: number }
  | { type: 'sessionExpired' }
  | { type: 'signedIn'; deviceCode: string; user: GitHubUser }
  | { type: 'userLoaded'; user: GitHubUser | null }

export const initialAuthState: AuthState = { status: 'loading' }

export const sessionExpiredNotice =
  'Your GitHub session has expired. Sign in again to continue.'

export const deviceCodeExpiredMessage =
  'The sign-in code expired before it was approved. Start again to get a new code.'

// Results from a device code the user has since moved on from (restarted or
// signed out) are ignored.
function isCurrentSession(
  state: AuthState,
  deviceCode: string
): state is Extract<AuthState, { status: 'polling' }> {
  return state.status === 'polling' && state.deviceCode === deviceCode
}

function reducePollFailure(
  state: AuthState,
  action: Extract<AuthAction, { type: 'pollFailed' }>
): AuthState {
  if (state.status !== 'polling' || state.deviceCode !== action.deviceCode) {
    return state
  }

  const isExpired =
    action.now >= state.expiresAt || /expired/i.test(action.message)

  return isExpired
    ? { message: deviceCodeExpiredMessage, reason: 'expired', status: 'error' }
    : { message: action.message, reason: 'failed', status: 'error' }
}

export function authReducer(state: AuthState, action: AuthAction): AuthState {
  switch (action.type) {
    case 'browserOpenFailed':
      return isCurrentSession(state, action.deviceCode)
        ? { ...state, browserOpenFailed: true }
        : state

    case 'deviceCodeReceived':
      return {
        browserOpenFailed: false,
        deviceCode: action.response.device_code,
        expiresAt: action.now + action.response.expires_in * 1000,
        interval: action.response.interval,
        status: 'polling',
        userCode: action.response.user_code,
        verificationUri: action.response.verification_uri
      }

    case 'deviceCodeRequestFailed':
      return { message: action.message, reason: 'failed', status: 'error' }

    case 'loginStarted':
      return { status: 'requesting' }

    case 'loggedOut':
      return { notice: null, status: 'idle' }

    case 'newSignInCleared':
      return state.status === 'authenticated'
        ? { ...state, isNewSignIn: false }
        : state

    case 'pollFailed':
      return reducePollFailure(state, action)

    case 'sessionExpired':
      return { notice: sessionExpiredNotice, status: 'idle' }

    case 'signedIn':
      return isCurrentSession(state, action.deviceCode)
        ? { isNewSignIn: true, status: 'authenticated', user: action.user }
        : state

    // Only the startup check loads the stored user; a late answer must not
    // undo a sign-in the user has already started.
    case 'userLoaded':
      if (state.status !== 'loading') {
        return state
      }

      return action.user
        ? { isNewSignIn: false, status: 'authenticated', user: action.user }
        : { notice: null, status: 'idle' }
  }
}

// The flat fields the sign-in screens read, derived from the state.
export interface AuthView {
  browserOpenFailed: boolean
  error: string | null
  isCodeExpired: boolean
  isNewSignIn: boolean
  status: AuthStatus
  user: GitHubUser | null
  userCode: string | null
  verificationUri: string | null
}

function authMessage(state: AuthState): string | null {
  if (state.status === 'error') {
    return state.message
  }

  return state.status === 'idle' ? state.notice : null
}

export function authView(state: AuthState): AuthView {
  const polling = state.status === 'polling' ? state : null
  const authenticated = state.status === 'authenticated' ? state : null

  return {
    browserOpenFailed: polling?.browserOpenFailed ?? false,
    error: authMessage(state),
    isCodeExpired: state.status === 'error' && state.reason === 'expired',
    isNewSignIn: authenticated?.isNewSignIn ?? false,
    status: state.status,
    user: authenticated?.user ?? null,
    userCode: polling?.userCode ?? null,
    verificationUri: polling?.verificationUri ?? null
  }
}
