import {
  pendingFields,
  type PendingField
} from '@/app/lib/mutations/pending-fields'
import { runOptimisticMutation } from '@/app/lib/mutations/run-optimistic-mutation'
import type { AppDispatch } from '@/app/store'
import { pullRequestsActions } from '@/app/store/pull-requests-slice'
import type { PullRequest } from '@/types/pull-request'

type PullRequestField = keyof PullRequest

// Fields GitHub derives from a changed field. They come back in the response
// and are committed along with the field itself.
const derivedFields: Partial<
  Record<PullRequestField, ReadonlyArray<PullRequestField>>
> = {
  body: ['bodyHtml'],
  state: ['closedAt', 'mergedAt']
}

export interface PullRequestMutation {
  // The optimistic values of the fields the mutation changes.
  changes: Partial<PullRequest>
  dispatch: AppDispatch
  errorMessage: string
  onCommit?: (updated: PullRequest) => void
  onOptimistic?: () => void
  onRollback?: () => void
  // The pull request as it was before the change.
  pullRequest: PullRequest
  request: () => Promise<PullRequest>
}

/**
 * Runs an optimistic mutation that touches only the fields in `changes`.
 * Success commits just those fields (and the ones GitHub derives from them)
 * from the response, and failure restores just their old values, so a
 * mutation of another field that runs at the same time is never undone.
 */
export function runPullRequestMutation({
  changes,
  dispatch,
  errorMessage,
  onCommit,
  onOptimistic,
  onRollback,
  pullRequest,
  request
}: PullRequestMutation): void {
  const changedFields = Object.keys(changes) as PullRequestField[]
  const committedFields = withDerivedFields(changedFields)
  const id = pullRequest.id

  runOptimisticMutation({
    optimistic: () => {
      dispatch(pullRequestsActions.patchPullRequest({ changes, id }))
      onOptimistic?.()
    },
    pendingFields: committedFields.map(
      (field): PendingField => pendingFields.pullRequest(id, field)
    ),
    request,
    commit: (updated) => {
      dispatch(
        pullRequestsActions.patchPullRequest({
          changes: pick(updated, committedFields),
          id
        })
      )
      onCommit?.(updated)
    },
    rollback: () => {
      dispatch(
        pullRequestsActions.patchPullRequest({
          changes: pick(pullRequest, changedFields),
          id
        })
      )
      onRollback?.()
    },
    errorMessage
  })
}

function pick(
  pullRequest: PullRequest,
  fields: ReadonlyArray<PullRequestField>
): Partial<PullRequest> {
  return Object.fromEntries(
    fields.map((field) => [field, pullRequest[field]])
  ) as Partial<PullRequest>
}

function withDerivedFields(
  fields: ReadonlyArray<PullRequestField>
): PullRequestField[] {
  return [
    ...new Set(
      fields.flatMap((field) => [field, ...(derivedFields[field] ?? [])])
    )
  ]
}
