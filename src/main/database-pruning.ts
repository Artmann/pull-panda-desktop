const pruneIntervalMs = 24 * 60 * 60 * 1000

// Prunes the database once at startup and then once a day. A run that fails
// is logged and the next one tries again.
export function startDatabasePruning(
  prune: () => Promise<void>,
  intervalMs: number = pruneIntervalMs
): () => void {
  const run = () => {
    prune().catch((error: unknown) => {
      console.error('Failed to prune the database:', error)
    })
  }

  run()

  const timer = setInterval(run, intervalMs)

  return () => {
    clearInterval(timer)
  }
}
