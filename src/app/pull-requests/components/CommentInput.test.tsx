/**
 * @vitest-environment jsdom
 */
import { configureStore } from '@reduxjs/toolkit'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createComment } from '@/app/lib/api'
import { AuthProvider } from '@/app/lib/store/authContext'
import { createCommentFixture } from '@/app/pull-requests/tasks/__test-helpers__/factories'
import commentsReducer from '@/app/store/comments-slice'
import draftsReducer, { getDraftKeyForComment } from '@/app/store/drafts-slice'

import { NewCommentForm } from './CommentInput'

vi.mock('@/app/lib/api', () => ({
  createComment: vi.fn(),
  syncPullRequestDetails: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn() }
}))

vi.stubGlobal('auth', {
  clearToken: vi.fn(),
  getUser: vi.fn().mockResolvedValue({
    avatar_url: 'https://example.com/me.png',
    id: 1,
    login: 'me',
    name: 'Me'
  }),
  onSessionExpired: vi.fn(() => vi.fn()),
  openUrl: vi.fn(),
  pollForToken: vi.fn(),
  requestDeviceCode: vi.fn()
})

const draftKey = getDraftKeyForComment('pr-1')

function createTestStore() {
  return configureStore({
    reducer: { comments: commentsReducer, drafts: draftsReducer },
    preloadedState: {
      comments: { items: [] },
      drafts: { [draftKey]: 'Looks good to me' }
    }
  })
}

async function renderForm(store: ReturnType<typeof createTestStore>) {
  await act(async () => {
    render(
      <Provider store={store}>
        <AuthProvider>
          <NewCommentForm
            owner="octocat"
            pullNumber={7}
            pullRequestId="pr-1"
            repo="demo"
          />
        </AuthProvider>
      </Provider>
    )
  })

  // Let the auth provider resolve the signed-in user.
  await act(async () => {
    await Promise.resolve()
  })
}

function pressControlEnter() {
  fireEvent.keyDown(screen.getByLabelText('Comment'), {
    ctrlKey: true,
    key: 'Enter'
  })
}

describe('NewCommentForm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('replaces the placeholder with the posted comment', async () => {
    const posted = createCommentFixture({
      body: 'Looks good to me',
      id: 'comment-real',
      pullRequestId: 'pr-1'
    })

    vi.mocked(createComment).mockResolvedValue(posted)

    const store = createTestStore()

    await renderForm(store)

    await act(async () => {
      pressControlEnter()
    })

    await waitFor(() => {
      expect(store.getState().comments).toEqual({ items: [posted] })
    })

    expect(store.getState().drafts).toEqual({})
  })

  it('submits only once when Ctrl+Enter is pressed twice quickly', async () => {
    vi.mocked(createComment).mockResolvedValue(
      createCommentFixture({ id: 'comment-real', pullRequestId: 'pr-1' })
    )

    const store = createTestStore()

    await renderForm(store)

    await act(async () => {
      pressControlEnter()
      pressControlEnter()
    })

    expect(createComment).toHaveBeenCalledTimes(1)
  })

  it('removes the placeholder, restores the draft and shows a toast on failure', async () => {
    vi.mocked(createComment).mockRejectedValue(new Error('GitHub is down'))

    const store = createTestStore()

    await renderForm(store)

    await act(async () => {
      pressControlEnter()
    })

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('GitHub is down')
    })

    expect(store.getState()).toEqual({
      comments: { items: [] },
      drafts: { [draftKey]: 'Looks good to me' }
    })
    expect(screen.getByLabelText('Comment')).toEqual(
      screen.getByDisplayValue('Looks good to me')
    )
  })
})
