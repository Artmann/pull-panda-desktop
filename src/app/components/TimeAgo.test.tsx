/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/app/components/ui/tooltip'

import { TimeAgo } from './TimeAgo'

describe('TimeAgo', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:30Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps the relative time current as minutes pass', () => {
    render(<TimeAgo dateTime="2026-01-01T10:00:00Z" />, {
      wrapper: TooltipProvider
    })

    expect(screen.getByText('just now')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(60_000)
    })

    expect(screen.getByText('1min ago')).toBeInTheDocument()
  })
})
