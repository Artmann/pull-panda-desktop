import type { Meta, StoryObj } from '@storybook/react-vite'

import type { SyncStatus } from '@/types/sync-status'

import { SyncStatusIndicator } from './SyncStatusIndicator'

const threeMinutesAgo = Date.now() - 3 * 60_000

const synchronized: SyncStatus = { kind: 'idle', lastSyncedAt: threeMinutesAgo }

const meta = {
  title: 'Components/SyncStatusIndicator',
  component: SyncStatusIndicator,
  parameters: { layout: 'centered' },
  tags: ['autodocs'],
  args: {
    onRetry: () => undefined,
    status: synchronized
  },
  decorators: [
    (Story) => (
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground w-96">
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof SyncStatusIndicator>

export default meta

type Story = StoryObj<typeof meta>

export const Synchronized: Story = {}

export const SyncingInBackground: Story = {
  args: { status: { kind: 'syncing', lastSyncedAt: threeMinutesAgo } }
}

export const FirstSync: Story = {
  args: { status: { kind: 'syncing', lastSyncedAt: null } }
}

export const Failing: Story = {
  args: {
    status: {
      kind: 'error',
      lastSyncedAt: threeMinutesAgo,
      message: "Can't reach GitHub. Check your internet connection.",
      since: Date.UTC(2026, 0, 1, 9, 30)
    }
  }
}

export const PausedForRateLimit: Story = {
  args: {
    status: {
      kind: 'backoff',
      reason: 'rate-limit',
      until: Date.UTC(2026, 0, 1, 10, 15)
    }
  }
}

export const SignedOut: Story = { args: { status: { kind: 'signedOut' } } }
