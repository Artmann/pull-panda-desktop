import type { BrowserWindow } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ipcChannels } from '../lib/ipc/channels'
import type { PullRequest } from '../types/pull-request'
import {
  sendPullRequestResourceEvents,
  setCachedUserLogin
} from './send-resource-events'

const bootstrap = vi.hoisted(() => ({
  getPullRequest: vi.fn(),
  getPullRequestDetails: vi.fn()
}))

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: (): BrowserWindow[] => [] }
}))
vi.mock('./bootstrap', () => bootstrap)

const pullRequest = { id: 'pr-1', title: 'Ship it' } as PullRequest

const details = {
  checks: [{ id: 'check-1' }],
  comments: [{ id: 'comment-1' }],
  commits: [{ id: 'commit-1' }],
  files: [{ id: 'file-1' }],
  pendingReview: { gitHubId: 'PRR_1', id: 'review-1' },
  reactions: [] as Array<{ id: string }>,
  reviews: [{ id: 'review-2' }],
  reviewThreads: [{ id: 'thread-1' }]
}

function createWindow() {
  const send = vi.fn()
  const window = {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, send }
  } as unknown as BrowserWindow

  return { send, window }
}

describe('sendPullRequestResourceEvents', () => {
  beforeEach(() => {
    setCachedUserLogin(undefined)
    bootstrap.getPullRequest.mockResolvedValue(pullRequest)
    bootstrap.getPullRequestDetails.mockResolvedValue(details)
  })

  it('sends everything for the pull request as one message', async () => {
    const { send, window } = createWindow()

    await sendPullRequestResourceEvents(window, 'pr-1', 'octocat')

    expect(send.mock.calls).toEqual([
      [
        ipcChannels.ResourceUpdated,
        {
          data: {
            checks: details.checks,
            comments: details.comments,
            commits: details.commits,
            files: details.files,
            pendingReview: {
              gitHubId: 'PRR_1',
              id: 'review-1',
              isCollapsed: false,
              pullRequestId: 'pr-1'
            },
            pullRequest,
            reactions: [],
            reviews: details.reviews,
            reviewThreads: details.reviewThreads
          },
          pullRequestId: 'pr-1',
          type: 'pull-request-snapshot'
        }
      ]
    ])
  })

  it('leaves the pending review out when the user is unknown', async () => {
    const { send, window } = createWindow()

    await sendPullRequestResourceEvents(window, 'pr-1')

    expect(send).toHaveBeenCalledTimes(1)
    expect(Object.keys(send.mock.calls[0][1].data)).not.toContain(
      'pendingReview'
    )
  })

  it('sends just the pull request when it has no stored details', async () => {
    bootstrap.getPullRequestDetails.mockResolvedValue(null)

    const { send, window } = createWindow()

    await sendPullRequestResourceEvents(window, 'pr-1', 'octocat')

    expect(send.mock.calls).toEqual([
      [
        ipcChannels.ResourceUpdated,
        { data: pullRequest, pullRequestId: 'pr-1', type: 'pull-request' }
      ]
    ])
  })
})
