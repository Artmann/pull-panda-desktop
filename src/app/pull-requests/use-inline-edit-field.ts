import { useState } from 'react'

import { updatePullRequest } from '@/app/lib/api'
import { pendingFields } from '@/app/lib/mutations/pending-fields'
import { runOptimisticMutation } from '@/app/lib/mutations/run-optimistic-mutation'
import { useAppDispatch } from '@/app/store/hooks'
import { pullRequestsActions } from '@/app/store/pull-requests-slice'
import type { PullRequest } from '@/types/pull-request'

interface SaveDecision {
  optimisticPullRequest: PullRequest
  payload: {
    body?: string
    isDraft?: boolean
    state?: 'open' | 'closed'
    title?: string
  }
}

interface UseInlineEditFieldOptions {
  pullRequest: PullRequest
  initialDraft: string
  buildSave: (draft: string) => SaveDecision | null
  errorMessage: string
}

export function useInlineEditField({
  pullRequest,
  initialDraft,
  buildSave,
  errorMessage
}: UseInlineEditFieldOptions) {
  const [isEditing, setIsEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const dispatch = useAppDispatch()
  const isMerged = pullRequest.state === 'MERGED'

  const startEdit = () => {
    if (isMerged) {
      return
    }

    setDraft(initialDraft)
    setIsEditing(true)
  }

  const cancel = () => {
    setIsEditing(false)
    setDraft('')
  }

  const save = () => {
    const decision = buildSave(draft)

    if (!decision) {
      setIsEditing(false)

      return
    }

    setIsEditing(false)

    const originalPullRequest = pullRequest
    const changedFields = Object.keys(decision.payload) as Array<
      keyof SaveDecision['payload']
    >

    runOptimisticMutation({
      optimistic: () =>
        dispatch(
          pullRequestsActions.upsertItem(decision.optimisticPullRequest)
        ),
      pendingFields: changedFields.map((field) =>
        pendingFields.pullRequest(pullRequest.id, field)
      ),
      request: () =>
        updatePullRequest({
          ...decision.payload,
          owner: pullRequest.repositoryOwner,
          pullNumber: pullRequest.number,
          pullRequestId: pullRequest.id,
          repo: pullRequest.repositoryName
        }),
      commit: (updated) => dispatch(pullRequestsActions.upsertItem(updated)),
      rollback: () =>
        dispatch(pullRequestsActions.upsertItem(originalPullRequest)),
      errorMessage
    })
  }

  return {
    cancel,
    draft,
    isEditing,
    isMerged,
    save,
    setDraft,
    startEdit
  }
}
