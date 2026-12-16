/**
 * @vitest-environment jsdom
 */
import { act, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useMinuteClock } from './minute-clock'

function Clock(): null {
  useMinuteClock()

  return null
}

describe('useMinuteClock', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T10:00:30Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('moves on at the start of each minute', () => {
    const { result } = renderHook(() => useMinuteClock())
    const start = result.current

    act(() => {
      vi.advanceTimersByTime(29_000)
    })

    expect(result.current).toEqual(start)

    act(() => {
      vi.advanceTimersByTime(1_000)
    })

    expect(result.current).toEqual(start + 1)
  })

  it('runs one timer for every subscriber and stops when the last leaves', () => {
    const { unmount } = render(
      <>
        <Clock />
        <Clock />
        <Clock />
      </>
    )

    expect(vi.getTimerCount()).toEqual(1)

    unmount()

    expect(vi.getTimerCount()).toEqual(0)
  })
})
