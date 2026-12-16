import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MemoryCache } from './memory-cache'

describe('MemoryCache', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns undefined for a key that was never set', () => {
    const cache = new MemoryCache<string>()

    expect(cache.get('missing')).toEqual(undefined)
  })

  it('reuses a cached null until it expires', () => {
    const cache = new MemoryCache<string | null>()

    cache.set('main', null, 1000)

    const beforeExpiry = cache.get('main')

    vi.advanceTimersByTime(1000)

    const atExpiry = cache.get('main')

    vi.advanceTimersByTime(1)

    const afterExpiry = cache.get('main')

    expect({ afterExpiry, atExpiry, beforeExpiry }).toEqual({
      afterExpiry: undefined,
      atExpiry: null,
      beforeExpiry: null
    })
  })

  it('returns the cached value before it expires', () => {
    const cache = new MemoryCache<{ name: string }>()

    cache.set('repo', { name: 'demo' }, 1000)

    expect(cache.get('repo')).toEqual({ name: 'demo' })
  })
})
