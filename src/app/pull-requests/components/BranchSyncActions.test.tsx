/**
 * @vitest-environment jsdom
 */
import { fireEvent, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { syncPullRequestDetails, updatePullRequestBranch } from '@/app/lib/api'
import { createStore } from '@/app/store'
import { mergeOptionsActions } from '@/app/store/merge-options-slice'

import { noMergeAutomation } from '../__test-helpers__/merge-options-fixtures'
import { renderWithProviders } from '../__test-helpers__/test-utils'
import { createPullRequest } from '../tasks/__test-helpers__/factories'
import { BranchSyncActions } from './BranchSyncActions'

vi.mock('@/app/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/lib/api')>()),
  syncPullRequestDetails: vi.fn(),
  updatePullRequestBranch: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() }
}))

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function renderBehindBranch() {
  const pullRequest = createPullRequest()
  const store = createStore({
    pullRequests: { initialized: true, items: [pullRequest] }
  } as never)

  store.dispatch(
    mergeOptionsActions.setForPullRequest({
      options: {
        ...noMergeAutomation,
        allowMergeCommit: true,
        allowRebaseMerge: true,
        allowSquashMerge: true,
        mergeable: true,
        mergeableState: 'behind',
        requirements: []
      },
      pullRequestId: pullRequest.id
    })
  )

  renderWithProviders(<BranchSyncActions pullRequest={pullRequest} />, store)

  fireEvent.click(screen.getByRole('button', { name: 'Update branch' }))
}

describe('BranchSyncActions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('reports a successful update even when the refresh after it fails', async () => {
    vi.mocked(updatePullRequestBranch).mockResolvedValue()
    vi.mocked(syncPullRequestDetails).mockRejectedValue(new Error('Offline'))

    renderBehindBranch()
    await flush()

    expect(vi.mocked(toast.success).mock.calls).toEqual([
      ['Branch updated with the latest changes from the base branch.']
    ])
    expect(vi.mocked(toast.error).mock.calls).toEqual([
      [
        'Branch updated, but the pull request could not be refreshed. It will refresh on the next sync.'
      ]
    ])
  })

  it('reports a failed update', async () => {
    vi.mocked(updatePullRequestBranch).mockRejectedValue(
      new Error('Merge conflict')
    )

    renderBehindBranch()
    await flush()

    expect(syncPullRequestDetails).not.toHaveBeenCalled()
    expect(vi.mocked(toast.error).mock.calls).toEqual([
      ['Failed to update branch: Merge conflict']
    ])
  })
})
