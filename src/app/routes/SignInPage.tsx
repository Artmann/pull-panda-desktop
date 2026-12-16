import { AlertCircleIcon, Github, Loader2 } from 'lucide-react'

import logo from '@/assets/logo-transparent.png'
import { DeviceCodeCard } from '@/app/components/auth/DeviceCodeCard'
import { Alert, AlertDescription, AlertTitle } from '@/app/components/ui/alert'
import { Button } from '@/app/components/ui/button'
import { useAuth } from '@/app/lib/store/authContext'

export function SignInPage() {
  const {
    browserOpenFailed,
    error,
    isCodeExpired,
    openVerificationUrl,
    startLogin,
    status,
    userCode,
    verificationUri
  } = useAuth()

  const isLoading = status === 'requesting'
  const isPolling = status === 'polling' && userCode && verificationUri
  const signInLabel = isCodeExpired ? 'Get a new code' : 'Sign in with GitHub'

  return (
    <div className="w-full h-full flex flex-col justify-center items-center p-8">
      {isPolling ? (
        <DeviceCodeCard
          browserOpenFailed={browserOpenFailed}
          userCode={userCode}
          verificationUri={verificationUri}
          onOpenUrl={openVerificationUrl}
        />
      ) : (
        <div>
          <div className="flex flex-col items-center gap-4">
            <div className="flex flex-col items-center gap-2">
              <img
                alt="Pull Panda"
                className="size-16 object-contain"
                src={logo}
              />

              <h1 className="text-3xl font-semibold">Pull Panda</h1>
            </div>

            <div className="text-muted-foreground text-center text-lg mb-4">
              Make great code reviews the default for your team.
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertCircleIcon />
                <AlertTitle>
                  {isCodeExpired ? 'Sign-in code expired' : 'Sign in failed'}
                </AlertTitle>
                <AlertDescription>
                  <div>{error}</div>
                </AlertDescription>
              </Alert>
            )}

            <div className="py-4">
              <Button
                className="gap-2"
                disabled={isLoading}
                size="lg"
                onClick={startLogin}
              >
                {isLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Github className="h-5 w-5" />
                )}
                {isLoading ? 'Connecting...' : signInLabel}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
