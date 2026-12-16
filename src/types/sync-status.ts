// What the background sync is doing, as shown in the footer. Times are epoch
// milliseconds. `lastSyncedAt` is when the last sync succeeded, or null when
// none has yet this session.
export type SyncStatus =
  | { kind: 'backoff'; reason: SyncBackoffReason; until: number }
  | {
      kind: 'error'
      lastSyncedAt: number | null
      message: string
      since: number
    }
  | { kind: 'idle'; lastSyncedAt: number | null }
  | { kind: 'signedOut' }
  | { kind: 'syncing'; lastSyncedAt: number | null }

export type SyncBackoffReason = 'rate-limit'
