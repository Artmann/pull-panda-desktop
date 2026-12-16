/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { formatPauseEnd, SyncStatusIndicator } from './SyncStatusIndicator'

const now = Date.UTC(2026, 11, 16, 12, 0)
const fiveMinutesAgo = now - 5 * 60_000

describe('SyncStatusIndicator', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows when it last synced, without a retry action', () => {
    render(
      <SyncStatusIndicator
        onRetry={vi.fn()}
        status={{ kind: 'idle', lastSyncedAt: fiveMinutesAgo }}
      />
    )

    expect(screen.getByText('Synced 5min ago')).toBeTruthy()
    expect(screen.queryByRole('button')).toEqual(null)
  })

  it('keeps the last sync time while a background sync runs', () => {
    render(
      <SyncStatusIndicator
        onRetry={vi.fn()}
        status={{ kind: 'syncing', lastSyncedAt: now - 30_000 }}
      />
    )

    expect(screen.getByText('Synced just now')).toBeTruthy()
  })

  it('shows that the first sync is under way', () => {
    render(
      <SyncStatusIndicator
        onRetry={vi.fn()}
        status={{ kind: 'syncing', lastSyncedAt: null }}
      />
    )

    expect(screen.getByText('Syncing pull requests…')).toBeTruthy()
  })

  it('shows how stale the data is when syncing fails', () => {
    render(
      <SyncStatusIndicator
        onRetry={vi.fn()}
        status={{
          kind: 'error',
          lastSyncedAt: fiveMinutesAgo,
          message: "Can't reach GitHub.",
          since: now
        }}
      />
    )

    expect(
      screen.getByText(
        "Sync failed · Can't reach GitHub. · last synced 5min ago"
      )
    ).toBeTruthy()
  })

  it('shows the failure message and retries on click', () => {
    const onRetry = vi.fn()

    render(
      <SyncStatusIndicator
        onRetry={onRetry}
        status={{
          kind: 'error',
          lastSyncedAt: null,
          message: 'GitHub denied access.',
          since: 0
        }}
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
