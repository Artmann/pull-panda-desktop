/**
 * @vitest-environment jsdom
 */
import { configureStore } from '@reduxjs/toolkit'
import { act, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/app/components/ui/tooltip'
import pullRequestsReducer from '@/app/store/pull-requests-slice'

import { createMockPullRequest } from '../__test-helpers__/pull-request-fixtures'
import { PullRequestSidebarRow } from './PullRequestSidebarRow'

const store = configureStore({ reducer: { pullRequests: pullRequestsReducer } })

function Providers({ children }: { children: ReactNode }) {
  return (
    <Provider store={store}>
      <TooltipProvider>{children}</TooltipProvider>
    </Provider>
  )
}

describe('PullRequestSidebarRow', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:30Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the relative update time current as minutes pass', () => {
    render(
      <PullRequestSidebarRow
        isSelected={false}
        onSelect={() => undefined}
        row={{
          checkRollup: 'passing',
          mergeReadiness: 'needs-review',
          needsAttention: false,
          pullRequest: createMockPullRequest({
            updatedAt: '2026-01-01T10:00:00Z'
          }),
          unread: false
        }}
      />,
      { wrapper: Providers }
    )

    expect(screen.getByText('just now')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(60_000)
    })

    expect(screen.getByText('1min ago')).toBeInTheDocument()
  })
})
