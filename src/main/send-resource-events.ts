import { BrowserWindow } from 'electron'

import { ipcChannels } from '../lib/ipc/channels'
import { getPullRequest, getPullRequestDetails } from './bootstrap'
import type {
  PullRequestSnapshot,
  ResourceUpdatedEvent
} from '../types/ipc-events'

let cachedUserLogin: string | undefined

export function getCachedUserLogin(): string | undefined {
  return cachedUserLogin
}

export function setCachedUserLogin(login: string | undefined): void {
  cachedUserLogin = login
}

export async function broadcastPullRequestResourceEvents(
  pullRequestId: string,
  userLogin?: string
): Promise<void> {
  for (const window of BrowserWindow.getAllWindows()) {
    try {
      await sendPullRequestResourceEvents(window, pullRequestId, userLogin)
    } catch (error) {
      console.warn(
        'Failed to send pull request resource events to window:',
        error
      )
    }
  }
}

export function broadcastResourceUpdated(event: ResourceUpdatedEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    sendEvent(window, event)
  }
}

// Sends everything stored for one pull request as a single message, so the
// renderer applies it in one store update instead of one per resource.
export async function sendPullRequestResourceEvents(
  window: BrowserWindow,
  pullRequestId: string,
  userLogin?: string
): Promise<void> {
  const pullRequest = await getPullRequest(pullRequestId)
  const effectiveUserLogin = userLogin ?? cachedUserLogin
  const details = await getPullRequestDetails(pullRequestId, effectiveUserLogin)

  if (!details) {
    if (pullRequest) {
      sendEvent(window, {
        data: pullRequest,
        pullRequestId,
        type: 'pull-request'
      })
    }

    return
  }

  const snapshot: PullRequestSnapshot = {
    checks: details.checks,
    comments: details.comments,
    commits: details.commits,
    files: details.files,
    pullRequest,
    reactions: details.reactions,
    reviews: details.reviews,
    reviewThreads: details.reviewThreads
  }

  // Without a user the pending review can't be looked up, so it is left out
  // rather than sent as "none" and clearing the one in the store.
  if (effectiveUserLogin) {
    snapshot.pendingReview = details.pendingReview
      ? { ...details.pendingReview, isCollapsed: false, pullRequestId }
      : null
  }

  sendEvent(window, {
    data: snapshot,
    pullRequestId,
    type: 'pull-request-snapshot'
  })
}

function sendEvent(window: BrowserWindow, event: ResourceUpdatedEvent): void {
  if (window.isDestroyed() || window.webContents.isDestroyed()) {
    return
  }

  try {
    window.webContents.send(ipcChannels.ResourceUpdated, event)
  } catch (error) {
    console.warn('Failed to send ResourceUpdated event to window:', error)
  }
}
