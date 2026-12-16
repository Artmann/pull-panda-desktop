/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { formatPauseEnd, SyncStatusIndicator } from './SyncStatusIndicator'

describe('SyncStatusIndicator', () => {
  it('shows the synchronized state without a retry action', () => {
    render(
      <SyncStatusIndicator
        onRetry={vi.fn()}
        status={{ kind: 'idle', lastSyncedAt: 1000 }}
      />
    )

    expect(screen.getByText('Synchronized · pull requests')).toBeTruthy()
    expect(screen.queryByRole('button')).toEqual(null)
  })

  it('shows the failure message and retries on click', () => {
    const onRetry = vi.fn()

    render(
      <SyncStatusIndicator
        onRetry={onRetry}
        status={{ kind: 'error', message: 'GitHub denied access.', since: 0 }}
      />
    )

    expect(screen.getByText('Sync failed · GitHub denied access.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('shows when a rate-limit pause ends', () => {
    const until = new Date(2026, 0, 1, 14, 5).getTime()

    render(
      <SyncStatusIndicator
        onRetry={vi.fn()}
        status={{ kind: 'backoff', reason: 'rate-limit', until }}
      />
    )

    expect(
      screen.getByText(
        `Paused until ${formatPauseEnd(until)} · GitHub rate limit`
      )
    ).toBeTruthy()
    expect(formatPauseEnd(until)).toMatch(/14:05|2:05/)
    expect(screen.queryByRole('button')).toEqual(null)
  })

  it('shows that nothing syncs while signed out', () => {
    render(
      <SyncStatusIndicator
        onRetry={vi.fn()}
        status={{ kind: 'signedOut' }}
      />
    )

    expect(screen.getByText('Not syncing')).toBeTruthy()
  })
})
