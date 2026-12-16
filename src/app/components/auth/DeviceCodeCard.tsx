import { useState } from 'react'
import { Check, Copy, Loader2 } from 'lucide-react'
import { CopyToClipboardButton } from '@/app/components/CopyToClipboardButton'
import { Button } from '@/app/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/app/components/ui/card'

interface DeviceCodeCardProps {
  // The browser could not be opened automatically, so the card asks the user
  // to open the URL themselves.
  browserOpenFailed?: boolean
  onOpenUrl: () => void
  userCode: string
  verificationUri: string
}

export function DeviceCodeCard({
  browserOpenFailed = false,
  onOpenUrl,
  userCode,
  verificationUri
}: DeviceCodeCardProps) {
  const [copied, setCopied] = useState(false)

  const copyCode = async () => {
    await navigator.clipboard.writeText(userCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Sign in to GitHub</CardTitle>
        <CardDescription>
          Enter the code below at{' '}
          <button
            className="font-mono text-foreground text-xs cursor-pointer underline-offset-2 hover:underline"
            onClick={onOpenUrl}
            type="button"
          >
            {verificationUri}
          </button>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {browserOpenFailed && (
          <div
            className="rounded-md border border-border bg-muted/50 p-3 text-sm"
            role="alert"
          >
            <p>
              We couldn't open your browser. Open this address yourself and
              enter the code below.
            </p>
            <div className="mt-2 flex items-center gap-1">
              <code className="truncate font-mono text-xs">
                {verificationUri}
              </code>
              <CopyToClipboardButton
                label="Copy sign-in address"
                size="icon-xs"
                value={verificationUri}
              />
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <code className="rounded-lg bg-muted px-6 py-4 text-3xl font-semibold tracking-widest">
            {userCode}
          </code>
          <Button
            aria-label="Copy code"
            variant="outline"
            size="icon"
            onClick={copyCode}
            className="shrink-0"
          >
            {copied ? (
              <Check className="h-4 w-4 text-status-success-foreground" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
          </Button>
        </div>

        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Waiting for authorization...
        </div>
      </CardContent>
    </Card>
  )
}
