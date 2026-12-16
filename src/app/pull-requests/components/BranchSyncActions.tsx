import {
  ArrowDownToLineIcon,
  CheckIcon,
  Loader2Icon,
  SparklesIcon
} from 'lucide-react'
import { useCallback, useState, type ReactElement } from 'react'
import { toast } from 'sonner'

import { Button } from '@/app/components/ui/button'
import { syncPullRequestDetails, updatePullRequestBranch } from '@/app/lib/api'
import {
  mergeOptionsActions,
  selectMergeOptions
} from '@/app/store/merge-options-slice'
import { useAppDispatch, useAppSelector } from '@/app/store/hooks'
import type { PullRequest } from '@/types/pull-request'

import { useCopyPrompt } from './use-copy-prompt'

interface BranchSyncActionsProps {
  fullWidth?: boolean
  pullRequest: PullRequest
}

export function BranchSyncActions({
  fullWidth = true,
  pullRequest
}: BranchSyncActionsProps): ReactElement | null {
  const mergeOptions = useAppSelector((state) =>
    selectMergeOptions(state, pullRequest.id)
  )

  if (!mergeOptions) {
    return null
  }

  if (mergeOptions.mergeableState === 'behind') {
    return (
      <UpdateBranchButton
        fullWidth={fullWidth}
        pullRequest={pullRequest}
      />
    )
  }

  if (mergeOptions.mergeableState === 'dirty') {
    return (
      <CopyConflictPromptButton
        fullWidth={fullWidth}
        pullRequest={pullRequest}
      />
    )
  }

  return null
}

interface ActionButtonProps {
  fullWidth: boolean
  pullRequest: PullRequest
}

function UpdateBranchButton({
  fullWidth,
  pullRequest
}: ActionButtonProps): ReactElement {
  const dispatch = useAppDispatch()
  const [isUpdating, setIsUpdating] = useState(false)

  const handleClick = useCallback(() => {
    setIsUpdating(true)

    updatePullRequestBranch({
      owner: pullRequest.repositoryOwner,
      pullNumber: pullRequest.number,
      pullRequestId: pullRequest.id,
      repo: pullRequest.repositoryName
    })
      .then(() => {
        dispatch(mergeOptionsActions.clearForPullRequest(pullRequest.id))
        toast.success(
          'Branch updated with the latest changes from the base branch.'
        )
        refreshPullRequest(pullRequest.id)
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'Unknown error'

        toast.error(`Failed to update branch: ${message}`)
      })
      .finally(() => {
        setIsUpdating(false)
      })
  }, [dispatch, pullRequest])

  return (
    <Button
      className={fullWidth ? 'w-full' : undefined}
      disabled={isUpdating}
      onClick={handleClick}
      size="sm"
      variant="outline"
    >
      {isUpdating ? (
        <Loader2Icon className="size-3 animate-spin" />
      ) : (
        <ArrowDownToLineIcon className="size-3" />
      )}
      {isUpdating ? 'Updating branch…' : 'Update branch'}
    </Button>
  )
}

// The branch is already updated at this point, so a failed refresh must not
// read as a failed update. The background sync picks the changes up later.
function refreshPullRequest(pullRequestId: string): void {
  syncPullRequestDetails(pullRequestId).catch(() => {
    toast.error(
      'Branch updated, but the pull request could not be refreshed. It will refresh on the next sync.'
    )
  })
}

function CopyConflictPromptButton({
  fullWidth,
  pullRequest
}: ActionButtonProps): ReactElement {
  const buildPrompt = useCallback(
    () => formatConflictPrompt(pullRequest),
    [pullRequest]
  )
  const { copy: handleClick, hasBeenClicked } = useCopyPrompt(buildPrompt)

  return (
    <Button
      className={fullWidth ? 'w-full' : undefined}
      onClick={handleClick}
      size="sm"
      variant="outline"
    >
      {hasBeenClicked ? (
        <CheckIcon className="size-3" />
      ) : (
        <SparklesIcon className="size-3" />
      )}
      {hasBeenClicked ? 'Copied' : 'Copy resolution prompt'}
    </Button>
  )
}

function formatConflictPrompt(pullRequest: PullRequest): string {
  const repo = `${pullRequest.repositoryOwner}/${pullRequest.repositoryName}`
  const branch =
    pullRequest.headRefName ?? `pr-${pullRequest.number.toString()}`

  return [
    `I have a merge conflict on PR #${pullRequest.number.toString()} in ${repo}.`,
    `Branch: \`${branch}\``,
    '',
    'Please help me:',
    `1. Check out \`${branch}\``,
    '2. Merge the base branch into it',
    '3. Resolve all conflicts, preserving intent from both sides',
    '4. Run tests and push'
  ].join('\n')
}
