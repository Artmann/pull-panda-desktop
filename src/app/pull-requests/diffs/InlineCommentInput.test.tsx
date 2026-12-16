/**
 * @vitest-environment jsdom
 */
import { fireEvent, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createReview } from '@/app/lib/api'
import { createStore } from '@/app/store'
import { getDraftKeyForInlineComment } from '@/app/store/drafts-slice'
import type { PendingReview } from '@/app/store/pending-reviews-slice'

import { renderWithProviders } from '../__test-helpers__/test-utils'
import { createPullRequest } from '../tasks/__test-helpers__/factories'
import { InlineCommentInput } from './InlineCommentInput'

vi.mock('@/app/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/lib/api')>()),
  createReview: vi.fn()
}))

vi.mock('@/app/lib/store/authContext', () => ({
  useAuth: () => ({ user: null as null })
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() }
}))

const pullRequest = createPullRequest()
const draftKey = getDraftKeyForInlineComment('pr-1', 'src/index.ts', 3, 'RIGHT')

function deferredReview() {
  let reject: (error: Error) => void = () => undefined
  let resolve: (review: PendingReview) => void = () => undefined

  vi.mocked(createReview).mockReturnValue(
    new Promise<PendingReview>((resolvePromise, rejectPromise) => {
      reject = rejectPromise
      resolve = resolvePromise
    })
  )

  return { reject, resolve }
}

function renderInput() {
  const store = createStore({
    pullRequests: { initialized: true, items: [pullRequest] }
  } as never)
  const onCancel = vi.fn()

  renderWithProviders(
    <InlineCommentInput
      filePath="src/index.ts"
      line={3}
      onCancel={onCancel}
      pullRequest={pullRequest}
      side="RIGHT"
    />,
    store
  )

  fireEvent.change(screen.getByPlaceholderText('Add a comment...'), {
    target: { value: 'Rename this' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'Comment' }))

  return { onCancel, store }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('InlineCommentInput', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
  })

  it('adds the comment straight away while the review starts', () => {
    deferredReview()

    const { onCancel, store } = renderInput()

    expect(store.getState().pendingReviewComments).toEqual({
      'pr-1': [
        {
          body: 'Rename this',
          id: expect.stringMatching(/^temp-/),
          line: 3,
          path: 'src/index.ts',
          side: 'RIGHT'
        }
      ]
    })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(createReview).toHaveBeenCalledTimes(1)
  })

  it('takes the comment back out and restores the draft when the review fails to start', async () => {
    const review = deferredReview()
    const { store } = renderInput()

    review.reject(new Error('Failed to start review'))
    await flush()

    expect(store.getState().pendingReviewComments).toEqual({})
    expect(store.getState().pendingReviews).toEqual({})
    expect(store.getState().drafts[draftKey]).toEqual('Rename this')
    expect(toast.error).toHaveBeenCalledWith('Failed to start review')
  })
})
