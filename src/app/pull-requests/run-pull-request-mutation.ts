import {
  pendingFields,
  type PendingField
} from '@/app/lib/mutations/pending-fields'
import { runOptimisticMutation } from '@/app/lib/mutations/run-optimistic-mutation'
import { runSerialMutation } from '@/app/lib/mutations/run-serial-mutation'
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
  // Edits that overwrite the same field, like typing a description and
  // ticking one of its checkboxes, share a key so they are sent in order and
  // only the last response is committed. See `runSerialMutation`.
  serialKey?: string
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
  request,
  serialKey
}: PullRequestMutation): void {
  const changedFields = Object.keys(changes) as PullRequestField[]
  const committedFields = withDerivedFields(changedFields)
  const id = pullRequest.id

  const mutation = {
    optimistic: () => {
      dispatch(pullRequestsActions.patchPullRequest({ changes, id }))
      onOptimistic?.()
    },
    pendingFields: committedFields.map(
      (field): PendingField => pendingFields.pullRequest(id, field)
    ),
    request,
    commit: (updated: PullRequest) => {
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
  }

  if (serialKey) {
    runSerialMutation({ ...mutation, key: serialKey })
  } else {
    runOptimisticMutation(mutation)
  }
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
