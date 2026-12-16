import { createAction } from '@reduxjs/toolkit'

import type { PullRequestSnapshot } from '@/types/ipc-events'

// One action for everything a pull request sync delivers, handled by each
// slice it touches, so a sync causes one store update instead of nine.
export const pullRequestSnapshotReceived = createAction<{
  pullRequestId: string
  snapshot: PullRequestSnapshot
}>('pullRequests/snapshotReceived')
