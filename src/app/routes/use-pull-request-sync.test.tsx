/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getMergeOptions, markPullRequestActive } from '@/app/lib/api'
import { createMockPullRequest } from '@/app/pull-requests/__test-helpers__/pull-request-fixtures'
import { createMergeOptions } from '@/app/pull-requests/tasks/__test-helpers__/factories'
import { createStore } from '@/app/store'

import {
  getMergeOptionsBackoff,
  useMergeOptionsPolling,
  usePullRequestFocus
} from './use-pull-request-sync'

vi.mock('@/app/lib/api', () => ({
  clearFocusedPullRequest: vi.fn(() => Promise.resolve()),
  getMergeOptions: vi.fn(),
  markPullRequestActive: vi.fn(),
  setFocusedPullRequest: vi.fn(() => Promise.resolve())
}))

function renderPolling() {
  const store = createStore()
  const pullRequest = createMockPullRequest({ id: 'pr-1', state: 'OPEN' })

  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )

  const { result } = renderHook(
    () => useMergeOptionsPolling(pullRequest, false),
    { wrapper }
  )

  return { result, store }
}

// Lets the pending getMergeOptions promise settle.
async function flush() {
  await act(async () => {
    await Promise.resolve()
  })
}

describe('usePullRequestFocus', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('logs instead of leaving a rejection unhandled when activation fails', async () => {
    const failure = new Error('Server is restarting')
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)

    vi.mocked(markPullRequestActive).mockRejectedValue(failure)

    renderHook(() => usePullRequestFocus('pr-1'))

    await flush()

    expect(consoleError).toHaveBeenCalledWith(
      'Failed to mark the pull request as active:',
      failure
    )
  })
})

describe('getMergeOptionsBackoff', () => {
  it('doubles the wait after each failure up to a minute', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(getMergeOptionsBackoff)).toEqual([
      3000, 6000, 12000, 24000, 48000, 60000, 60000
    ])
  })
})

describe('useMergeOptionsPolling', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(getMergeOptions).mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stores the failure and keeps retrying with backoff', async () => {
    const options = createMergeOptions()

    vi.mocked(getMergeOptions)
      .mockRejectedValueOnce(new Error('GitHub is unavailable.'))
      .mockRejectedValueOnce(new Error('GitHub is unavailable.'))
      .mockResolvedValueOnce(options)

    const { store } = renderPolling()

    await flush()

    expect(store.getState().mergeOptions).toEqual({
      'pr-1': { message: 'GitHub is unavailable.', status: 'error' }
    })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })

    expect(getMergeOptions).toHaveBeenCalledTimes(2)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000)
    })

    expect(getMergeOptions).toHaveBeenCalledTimes(3)
    expect(store.getState().mergeOptions).toEqual({
      'pr-1': { options, status: 'ready' }
    })
  })

  it('fetches straight away when you retry', async () => {
    const options = createMergeOptions()

    vi.mocked(getMergeOptions)
      .mockRejectedValueOnce(new Error('GitHub is unavailable.'))
      .mockResolvedValueOnce(options)

    const { result, store } = renderPolling()

    await flush()

    act(() => {
      result.current.retry()
    })

    expect(store.getState().mergeOptions).toEqual({
      'pr-1': { status: 'loading' }
    })

    await flush()

    expect(getMergeOptions).toHaveBeenCalledTimes(2)
    expect(store.getState().mergeOptions).toEqual({
      'pr-1': { options, status: 'ready' }
    })
  })
})
