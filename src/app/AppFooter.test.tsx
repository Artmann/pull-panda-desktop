/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { Provider } from 'react-redux'
import { describe, expect, it, vi } from 'vitest'

import { createStore } from '@/app/store'
import { resourceEventToAction } from '@/app/store/resource-event-to-action'
import { signedOut } from '@/app/store/signed-out'
import type { Task } from '@/types/task'

import { AppFooter } from './AppFooter'

const triggerSync = vi.fn()

vi.mock('@/app/lib/api', () => ({
  triggerSync: () => triggerSync()
}))

vi.mock('./components/UpdateIndicator', () => ({
  UpdateIndicator: (): null => null
}))

vi.mock('./commands/context', () => ({
  useCommandContext: () => ({ context: { view: 'home' } })
}))

vi.mock('./lib/store/authContext', () => ({
  useAuth: () => ({ user: { login: 'octocat' } })
}))

vi.mock('./lib/store/tasksContext', () => ({
  useTasks: () => ({ runningTasks: [] as Task[] })
}))

function renderFooter() {
  const store = createStore()

  render(
    <Provider store={store}>
      <AppFooter />
    </Provider>
  )

  return store
}

describe('AppFooter', () => {
  it('shows that the first sync is under way by default', () => {
    renderFooter()

    expect(screen.getByText('Syncing pull requests…')).toBeTruthy()
  })

  it('shows a sync error from the main process and retries it', () => {
    const store = renderFooter()

    triggerSync.mockResolvedValue(undefined)

    act(() => {
      store.dispatch(
        resourceEventToAction({
          data: {
            kind: 'error',
            lastSyncedAt: null,
            message: 'GitHub denied access.',
            since: 0
          },
          type: 'sync-status'
        })
      )
    })

    expect(screen.getByText('Sync failed · GitHub denied access.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(triggerSync).toHaveBeenCalledTimes(1)
  })

  it('stops showing the error once signed out', () => {
    const store = renderFooter()

    act(() => {
      store.dispatch(
        resourceEventToAction({
          data: {
            kind: 'error',
            lastSyncedAt: null,
            message: 'GitHub denied access.',
            since: 0
          },
          type: 'sync-status'
        })
      )
      store.dispatch(signedOut())
    })

    expect(store.getState().syncStatus).toEqual({ kind: 'signedOut' })
    expect(screen.getByText('Not syncing')).toBeTruthy()
  })
})
