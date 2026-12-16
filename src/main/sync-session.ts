// Sync work belongs to the session of the account that started it. Signing
// out ends the session: every run started with its signal is interrupted, so
// a pass that is still in flight can't write the old account's data back
// after it was cleared.

let controller = new AbortController()

export function endSyncSession(): void {
  controller.abort()
  controller = new AbortController()
}

export function syncSessionSignal(): AbortSignal {
  return controller.signal
}

// Runs `run` over the items a few at a time. Once the signal is aborted no
// further batch starts; the batch already running finishes on its own.
export async function runInBatches<Item>(
  items: Item[],
  batchSize: number,
  run: (item: Item) => Promise<void>,
  signal: AbortSignal
): Promise<void> {
  for (let start = 0; start < items.length; start += batchSize) {
    if (signal.aborted) {
      return
    }

    await Promise.allSettled(items.slice(start, start + batchSize).map(run))
  }
}
