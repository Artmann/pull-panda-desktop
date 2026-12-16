import type { MergeOptions } from '@/app/lib/api'
import type { MergeOptionsState } from '@/app/store/merge-options-slice'
import type { MergeAutomation } from '@/types/merge-requirements'

/** Merge options fields for a pull request with no auto-merge and no queue. */
export const noMergeAutomation: MergeAutomation = {
  autoMergeRequest: null,
  isMergeQueueEnabled: false,
  mergeQueueEntry: null,
  mergeQueueMethod: null,
  viewerCanDisableAutoMerge: false,
  viewerCanEnableAutoMerge: false
}

/**
 * Builds the merge options store slice from options keyed by pull request id;
 * null stands for options that are still loading.
 */
export function createMergeOptionsState(
  optionsByPullRequestId: Record<string, MergeOptions | null>
): MergeOptionsState {
  return Object.fromEntries(
    Object.entries(optionsByPullRequestId).map(([pullRequestId, options]) => [
      pullRequestId,
      options ? { options, status: 'ready' } : { status: 'loading' }
    ])
  )
}
