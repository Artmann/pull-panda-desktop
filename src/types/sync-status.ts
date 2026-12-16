// What the background sync is doing, as shown in the footer. Times are epoch
// milliseconds.
export type SyncStatus =
  | { kind: 'backoff'; reason: SyncBackoffReason; until: number }
  | { kind: 'error'; message: string; since: number }
  | { kind: 'idle'; lastSyncedAt: number | null }
  | { kind: 'signedOut' }
  | { kind: 'syncing' }

export type SyncBackoffReason = 'rate-limit'
