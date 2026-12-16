import type { ReactElement } from 'react'

import { Button } from '@/app/components/ui/button'
import { cn } from '@/app/lib/utils'
import type { SyncStatus } from '@/types/sync-status'

interface SyncStatusIndicatorProps {
  onRetry: () => void
  status: SyncStatus
}

interface StatusPresentation {
  dotClassName: string
  label: string
}

export function formatPauseEnd(until: number): string {
  return new Date(until).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
  })
}

function presentStatus(status: SyncStatus): StatusPresentation {
  switch (status.kind) {
    case 'backoff':
      return {
        dotClassName: 'bg-status-warning-foreground',
        label: `Paused until ${formatPauseEnd(status.until)} · GitHub rate limit`
      }

    case 'error':
      return {
        dotClassName: 'bg-destructive',
        label: `Sync failed · ${status.message}`
      }

    case 'signedOut':
      return { dotClassName: 'bg-muted-foreground', label: 'Not syncing' }

    case 'idle':
    case 'syncing':
      return {
        dotClassName: 'bg-primary',
        label: 'Synchronized · pull requests'
      }
  }
}

// The footer's sync state: synchronized, paused for a rate limit, or failing
// with a way to try again.
export function SyncStatusIndicator({
  onRetry,
  status
}: SyncStatusIndicatorProps): ReactElement {
  const { dotClassName, label } = presentStatus(status)

  return (
    <>
      <span
        aria-hidden
        className={cn('size-1.5 rounded-full shrink-0', dotClassName)}
      />
      <span
        className="truncate"
        title={label}
      >
        {label}
      </span>
      {status.kind === 'error' ? (
        <Button
          onClick={onRetry}
          size="2xs"
          variant="ghost"
        >
          Retry
        </Button>
      ) : null}
    </>
  )
}
