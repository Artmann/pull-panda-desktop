import type { PreloadedState } from '@/app/store'
import type { BootstrapData } from '@/main/bootstrap'

export function buildPreloadedState(
  bootstrapData: BootstrapData | null
): PreloadedState {
  if (!bootstrapData) {
    return buildEmptyPreloadedState()
  }

  return {
    checks: { items: bootstrapData.checks },
    comments: { items: bootstrapData.comments },
    commits: { items: bootstrapData.commits },
    connectedRepos: {
      byFullName: bootstrapData.connectedRepos,
      checkoutsInProgress: {},
      initialized: true
    },
    modifiedFiles: { items: bootstrapData.modifiedFiles },
    pendingReviews: bootstrapData.pendingReviews,
    pullRequests: {
      items: bootstrapData.pullRequests,
      // Databases from before the sync time was recorded still have their
      // synced pull requests, which is just as good a sign.
      listSynced:
        bootstrapData.listSyncedAt !== null ||
        bootstrapData.pullRequests.length > 0
    },
    reactions: { items: bootstrapData.reactions },
    reviews: { items: bootstrapData.reviews },
    reviewThreads: { items: bootstrapData.reviewThreads }
  }
}

function buildEmptyPreloadedState(): PreloadedState {
  return {
    checks: { items: [] },
    comments: { items: [] },
    commits: { items: [] },
    connectedRepos: {
      byFullName: {},
      checkoutsInProgress: {},
      initialized: true
    },
    modifiedFiles: { items: [] },
    pendingReviews: {},
    pullRequests: { items: [], listSynced: false },
    reactions: { items: [] },
    reviews: { items: [] },
    reviewThreads: { items: [] }
  }
}
