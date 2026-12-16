/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Provider } from 'react-redux'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { updatePullRequest } from '@/app/lib/api'
import { createStore } from '@/app/store'

import { createPullRequest } from './tasks/__test-helpers__/factories'
import { useInlineEditField } from './use-inline-edit-field'

vi.mock('@/app/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/lib/api')>()),
  updatePullRequest: vi.fn()
}))

beforeEach(() => {
  vi.mocked(updatePullRequest).mockClear()
  vi.mocked(updatePullRequest).mockImplementation((request) =>
    Promise.resolve(createPullRequest({ title: request.title }))
  )
})

function renderTitleField() {
  const pullRequest = createPullRequest({ title: 'Old title' })
  const store = createStore({
    pullRequests: { initialized: true, items: [pullRequest] }
  } as never)

  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )

  const { result } = renderHook(
    () =>
      useInlineEditField({
        buildSave: (title) =>
          title === pullRequest.title
            ? null
            : { changes: { title }, payload: { title } },
        errorMessage: 'Failed to update title',
        initialDraft: pullRequest.title,
        pullRequest,
        serialKey: `pull-request-title:${pullRequest.id}`
      }),
    { wrapper }
  )

  act(() => result.current.startEdit())
  act(() => result.current.setDraft('New title'))

  return result
}

describe('useInlineEditField', () => {
  it('saves once when the editor blurs after Enter already saved', () => {
    const result = renderTitleField()
    // The blur handler belongs to the render that was showing the editor.
    const { save } = result.current

    act(() => {
      save()
      save()
    })

    expect(vi.mocked(updatePullRequest).mock.calls).toEqual([
      [
        {
          owner: 'pull-panda',
          pullNumber: 1,
          pullRequestId: 'pr-1',
          repo: 'panda',
          title: 'New title'
        }
      ]
    ])
  })

  it('does not save when the editor blurs after Escape cancelled', () => {
    const result = renderTitleField()
    const { cancel, save } = result.current

    act(() => {
      cancel()
      save()
    })

    expect(updatePullRequest).not.toHaveBeenCalled()
    expect(result.current.isEditing).toEqual(false)
  })
})
