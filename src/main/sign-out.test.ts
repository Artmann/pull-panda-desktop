import { describe, expect, it } from 'vitest'

import { signOut } from './sign-out'
import { endSyncSession, runInBatches, syncSessionSignal } from './sync-session'

describe('signOut', () => {
  it('stops syncing before it clears the token and the data', async () => {
    const steps: string[] = []

    const result = await signOut({
      clearData: async () => {
        steps.push('clearData')
      },
      clearToken: async () => {
        steps.push('clearToken')

        return { success: true }
      },
      stopSyncing: async () => {
        steps.push('stopSyncing')
      }
    })

    expect({ result, steps }).toEqual({
      result: { success: true },
      steps: ['stopSyncing', 'clearToken', 'clearData']
    })
  })
})

describe('sync session', () => {
  it('aborts work from the ended session and starts a fresh one', () => {
    const previous = syncSessionSignal()

    endSyncSession()

    expect({
      current: syncSessionSignal().aborted,
      previous: previous.aborted
    }).toEqual({ current: false, previous: true })
  })
})

describe('runInBatches', () => {
  it('starts no new batch after the session ends', async () => {
    const controller = new AbortController()
    const seen: number[] = []

    await runInBatches(
      [1, 2, 3, 4, 5],
      2,
      async (item) => {
        seen.push(item)

        if (item === 2) {
          controller.abort()
        }
      },
      controller.signal
    )

    expect(seen).toEqual([1, 2])
  })
})
