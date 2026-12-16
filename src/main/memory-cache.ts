interface CacheEntry<T> {
  expiresAt: number
  value: T
}

// A miss is `undefined`, so a cached `null` (a known absence, such as a
// branch without protection) is reused until it expires.
export class MemoryCache<T> {
  private entries = new Map<string, CacheEntry<T>>()

  get(key: string): T | undefined {
    const entry = this.entries.get(key)

    if (!entry) {
      return
    }

    if (Date.now() > entry.expiresAt) {
      this.entries.delete(key)

      return
    }

    return entry.value
  }

  set(key: string, value: T, ttlMs: number): void {
    this.entries.set(key, {
      expiresAt: Date.now() + ttlMs,
      value
    })
  }
}
