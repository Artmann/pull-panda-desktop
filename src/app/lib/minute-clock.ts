import { useSyncExternalStore } from 'react'

const minuteInMilliseconds = 60_000

const listeners = new Set<() => void>()

let timeoutId: ReturnType<typeof setTimeout> | null = null

function currentMinute(): number {
  return Math.floor(Date.now() / minuteInMilliseconds)
}

// Fires at the start of each minute rather than every 60 seconds from
// whenever the first subscriber arrived, so every timestamp moves on together.
function scheduleTick(): void {
  timeoutId = setTimeout(
    () => {
      for (const listener of listeners) {
        listener()
      }

      scheduleTick()
    },
    minuteInMilliseconds - (Date.now() % minuteInMilliseconds)
  )
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)

  if (timeoutId === null) {
    scheduleTick()
  }

  return () => {
    listeners.delete(listener)

    if (listeners.size === 0 && timeoutId !== null) {
      clearTimeout(timeoutId)
      timeoutId = null
    }
  }
}

/**
 * The current minute (minutes since the epoch), shared by every component
 * that shows a relative time. One timer runs for all of them, and only while
 * at least one is mounted, instead of a timer per timestamp.
 */
export function useMinuteClock(): number {
  return useSyncExternalStore(subscribe, currentMinute)
}
