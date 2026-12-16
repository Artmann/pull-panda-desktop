/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Provider } from 'react-redux'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { FullFileContents } from '../diffs/PierreDiff'

const { getFileContents } = vi.hoisted(() => ({
  getFileContents: vi.fn<() => Promise<FullFileContents>>()
}))

vi.mock('@/app/lib/api', () => ({ getFileContents }))

// The real diff renders through a worker pool; all this test needs is which
// full contents, if any, the card handed to it.
vi.mock('../diffs/PierreDiff', () => ({
  PierreDiff: ({ fullFile }: { fullFile?: FullFileContents }) => (
    <div data-testid="diff">{fullFile?.newContents ?? 'Patch only'}</div>
  )
}))

import { TooltipProvider } from '@/app/components/ui/tooltip'
import { createStore } from '@/app/store'
import type { ModifiedFile } from '@/types/pull-request-details'

import {
  createMockModifiedFile,
  createMockPullRequest
} from '../__test-helpers__/pull-request-fixtures'
import { defaultFileViewState } from './file-view-state'
import { ModifiedFileCard } from './ModifiedFileCard'

const pullRequest = createMockPullRequest({ id: 'pr-1' })

const firstPush = createMockModifiedFile({
  blobSha: 'blob-1',
  diffHunk: '@@ -1 +1 @@\n-old\n+first',
  filePath: 'src/expand.ts',
  id: 'file-expand',
  status: 'modified'
})

const secondPush: ModifiedFile = {
  ...firstPush,
  blobSha: 'blob-2',
  diffHunk: '@@ -1 +1 @@\n-old\n+second'
}

function renderCard(file: ModifiedFile) {
  const store = createStore()

  const card = (current: ModifiedFile) => (
    <Provider store={store}>
      <TooltipProvider>
        <ModifiedFileCard
          eager
          file={current}
          onViewStateChange={() => undefined}
          pullRequest={pullRequest}
          viewState={defaultFileViewState}
        />
      </TooltipProvider>
    </Provider>
  )

  const result = render(card(file))

  return {
    ...result,
    rerenderWith: (next: ModifiedFile) => result.rerender(card(next))
  }
}

async function expand() {
  await userEvent.click(
    screen.getByRole('button', {
      name: 'Load full file to expand unchanged lines'
    })
  )
}

describe('ModifiedFileCard full file', () => {
  beforeEach(() => {
    getFileContents.mockReset()
  })

  it('drops the loaded full file when a new push changes the file', async () => {
    getFileContents.mockResolvedValue({
      newContents: 'first contents',
      oldContents: 'old'
    })

    const { rerenderWith } = renderCard(firstPush)

    await expand()

    expect(await screen.findByText('first contents')).toBeInTheDocument()

    act(() => {
      rerenderWith(secondPush)
    })

    expect(screen.getByTestId('diff').textContent).toEqual('Patch only')
    expect(
      screen.getByRole('button', {
        name: 'Load full file to expand unchanged lines'
      })
    ).toBeInTheDocument()
  })

  it('does not reuse cached contents from an earlier push after remounting', async () => {
    getFileContents.mockResolvedValue({
      newContents: 'cached first contents',
      oldContents: 'old'
    })

    const first = renderCard({ ...firstPush, id: 'file-remount' })

    await expand()

    expect(await screen.findByText('cached first contents')).toBeInTheDocument()

    first.unmount()

    renderCard({ ...secondPush, id: 'file-remount' })

    expect(screen.getByTestId('diff').textContent).toEqual('Patch only')
  })

  it('reuses cached contents for the same push after remounting', async () => {
    getFileContents.mockResolvedValue({
      newContents: 'same push contents',
      oldContents: 'old'
    })

    const first = renderCard({ ...firstPush, id: 'file-same' })

    await expand()

    expect(await screen.findByText('same push contents')).toBeInTheDocument()

    first.unmount()

    renderCard({ ...firstPush, id: 'file-same' })

    expect(screen.getByTestId('diff').textContent).toEqual('same push contents')
    expect(getFileContents).toHaveBeenCalledTimes(1)
  })
})
