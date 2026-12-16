import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { startDatabasePruning } from './database-pruning'

describe('startDatabasePruning', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('prunes at startup and then once a day until stopped', () => {
    const prune = vi.fn().mockResolvedValue(undefined)
    const dayMs = 24 * 60 * 60 * 1000

    const stop = startDatabasePruning(prune)

    vi.advanceTimersByTime(dayMs)

    stop()

    vi.advanceTimersByTime(dayMs)

    expect(prune).toHaveBeenCalledTimes(2)
  })

  it('keeps running after a failed prune', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    const prune = vi
      .fn()
      .mockRejectedValueOnce(new Error('disk full'))
      .mockResolvedValue(undefined)

    const stop = startDatabasePruning(prune, 1000)

    await vi.advanceTimersByTimeAsync(1000)
    stop()

    expect({
      calls: prune.mock.calls.length,
      errors: consoleError.mock.calls
    }).toEqual({
      calls: 2,
      errors: [['Failed to prune the database:', new Error('disk full')]]
    })
  })
})
