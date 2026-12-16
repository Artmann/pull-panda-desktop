import type { ReactElement } from 'react'

import { formatTimestamp } from '@/app/components/TimeAgo'
import { Button } from '@/app/components/ui/button'
import { useMinuteClock } from '@/app/lib/minute-clock'
import { cn } from '@/app/lib/utils'
import type { SyncStatus } from '@/types/sync-status'

interface SyncStatusIndicatorProps {
  onRetry: () => void
  status: SyncStatus
}

interface StatusPresentation {
  dotClassName: string
  label: string
  title: string
}

export function formatPauseEnd(until: number): string {
  return new Date(until).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit'
  })
}

// "just now", "5min ago" and so on, for the last successful sync.
function formatLastSynced(lastSyncedAt: number): string {
  return formatTimestamp(new Date(lastSyncedAt).toISOString())
}

function formatSyncedAtExactly(lastSyncedAt: number): string {
  return new Date(lastSyncedAt).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short'
  })
}

function presentError(
  status: Extract<SyncStatus, { kind: 'error' }>
): StatusPresentation {
  const label = `Sync failed · ${status.message}`

  if (status.lastSyncedAt === null) {
    return { dotClassName: 'bg-destructive', label, title: label }
  }

  return {
    dotClassName: 'bg-destructive',
    label: `${label} · last synced ${formatLastSynced(status.lastSyncedAt)}`,
    title: `${label}\nLast synced ${formatSyncedAtExactly(status.lastSyncedAt)}`
  }
}

// A background run starting doesn't change the label, so the footer keeps
// showing the last sync time instead of flickering every few seconds.
function presentSynced(lastSyncedAt: number | null): StatusPresentation {
  if (lastSyncedAt === null) {
    const label = 'Syncing pull requests…'

    return { dotClassName: 'bg-primary', label, title: label }
  }

  return {
    dotClassName: 'bg-primary',
    label: `Synced ${formatLastSynced(lastSyncedAt)}`,
    title: `Last synced ${formatSyncedAtExactly(lastSyncedAt)}`
  }
}

function presentStatus(status: SyncStatus): StatusPresentation {
  switch (status.kind) {
    case 'backoff': {
      const label = `Paused until ${formatPauseEnd(status.until)} · GitHub rate limit`

      return {
        dotClassName: 'bg-status-warning-foreground',
        label,
        title: label
      }
    }

    case 'error':
      return presentError(status)

    case 'signedOut':
      return {
        dotClassName: 'bg-muted-foreground',
        label: 'Not syncing',
        title: 'Not syncing'
      }

    case 'idle':
    case 'syncing':
      return presentSynced(status.lastSyncedAt)
  }
}

// The footer's sync state: when it last synced, paused for a rate limit, or
// failing with a way to try again.
export function SyncStatusIndicator({
  onRetry,
  status
}: SyncStatusIndicatorProps): ReactElement {
  // Re-renders once a minute so "Synced 5min ago" doesn't go stale.
  useMinuteClock()

  const { dotClassName, label, title } = presentStatus(status)

  return (
    <>
      <span
        aria-hidden
        className={cn('size-1.5 rounded-full shrink-0', dotClassName)}
      />
      <span
        className="truncate"
        title={title}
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
