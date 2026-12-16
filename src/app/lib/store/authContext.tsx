import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  type Dispatch,
  type ReactNode
} from 'react'

import { trackEvent } from '@/app/lib/product-analytics'

import {
  authReducer,
  authView,
  initialAuthState,
  type AuthAction,
  type AuthView
} from './auth-state'

interface AuthContextValue extends AuthView {
  clearNewSignIn: () => void
  logout: () => Promise<void>
  openVerificationUrl: () => void
  startLogin: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

// Opens the GitHub device page. A refusal or failure only flags it: the code
// stays valid, so polling carries on while the user opens the page by hand.
function openDeviceCodePage(
  dispatch: Dispatch<AuthAction>,
  deviceCode: string,
  verificationUri: string
): void {
  const markFailed = () => dispatch({ deviceCode, type: 'browserOpenFailed' })

  window.auth
    .openUrl(verificationUri)
    .then((result) => {
      if (!result.success) {
        markFailed()
      }
    })
    .catch(markFailed)
}

function pollForSignIn(
  dispatch: Dispatch<AuthAction>,
  deviceCode: string,
  interval: number
): void {
  window.auth
    .pollForToken(deviceCode, interval)
    .then(() => window.auth.getUser())
    .then((user) => {
      if (!user) {
        throw new Error('Signed in, but GitHub did not return your account.')
      }

      dispatch({ deviceCode, type: 'signedIn', user })
      trackEvent({ name: 'signed_in' })
    })
    .catch((error: unknown) => {
      dispatch({
        deviceCode,
        message: errorMessage(error, 'Authentication failed'),
        now: Date.now(),
        type: 'pollFailed'
      })
    })
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(authReducer, initialAuthState)

  // Check for existing auth on mount, and go back to sign-in whenever GitHub
  // later rejects the stored token (revoked or expired).
  useEffect(() => {
    window.auth
      .getUser()
      .then((user) => dispatch({ type: 'userLoaded', user }))
      .catch(() => dispatch({ type: 'userLoaded', user: null }))

    return window.auth.onSessionExpired(() => {
      dispatch({ type: 'sessionExpired' })
    })
  }, [])

  const startLogin = useCallback(() => {
    dispatch({ type: 'loginStarted' })

    window.auth
      .requestDeviceCode()
      .then((response) => {
        dispatch({ now: Date.now(), response, type: 'deviceCodeReceived' })
        openDeviceCodePage(
          dispatch,
          response.device_code,
          response.verification_uri
        )
        pollForSignIn(dispatch, response.device_code, response.interval)
      })
      .catch((error: unknown) => {
        dispatch({
          message: errorMessage(error, 'Failed to start login'),
          type: 'deviceCodeRequestFailed'
        })
      })
  }, [])

  const logout = useCallback(async () => {
    await window.auth.clearToken()
    trackEvent({ name: 'signed_out' })
    dispatch({ type: 'loggedOut' })
  }, [])

  const pollingSession = state.status === 'polling' ? state : null

  const openVerificationUrl = useCallback(() => {
    if (pollingSession) {
      openDeviceCodePage(
        dispatch,
        pollingSession.deviceCode,
        pollingSession.verificationUri
      )
    }
  }, [pollingSession])

  const clearNewSignIn = useCallback(() => {
    dispatch({ type: 'newSignInCleared' })
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      ...authView(state),
      clearNewSignIn,
      logout,
      openVerificationUrl,
      startLogin
    }),
    [clearNewSignIn, logout, openVerificationUrl, startLogin, state]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)

  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }

  return context
}
