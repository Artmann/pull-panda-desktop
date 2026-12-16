/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { describe, expect, it, vi } from 'vitest'

import { createPullRequest } from '@/app/pull-requests/tasks/__test-helpers__/factories'
import { createStore } from '@/app/store'
import { pullRequestsActions } from '@/app/store/pull-requests-slice'

import { AccountSettings } from './account'

const logout = vi.fn()

vi.mock('@/app/lib/store/authContext', () => ({
  useAuth: () => ({ logout, user: { login: 'octocat' } })
}))

describe('AccountSettings', () => {
  it('clears pull requests from the store after signing out', async () => {
    const store = createStore()

    logout.mockResolvedValue(undefined)
    store.dispatch(pullRequestsActions.setItems([createPullRequest()]))

    render(
      <Provider store={store}>
        <AccountSettings />
      </Provider>
    )

    fireEvent.click(screen.getByText('Sign out'))

    await waitFor(() => {
      expect(store.getState().pullRequests).toEqual({
        initialized: false,
        items: []
      })
    })
    expect(logout).toHaveBeenCalledTimes(1)
  })
})
