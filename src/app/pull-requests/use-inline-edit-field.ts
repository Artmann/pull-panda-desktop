import { useState } from 'react'

import { updatePullRequest } from '@/app/lib/api'
import { useAppDispatch } from '@/app/store/hooks'
import type { PullRequest } from '@/types/pull-request'

import { runPullRequestMutation } from './run-pull-request-mutation'

interface SaveDecision {
  // The optimistic values of the fields being saved.
  changes: Partial<PullRequest>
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

    runPullRequestMutation({
      changes: decision.changes,
      dispatch,
      errorMessage,
      pullRequest,
      request: () =>
        updatePullRequest({
          ...decision.payload,
          owner: pullRequest.repositoryOwner,
          pullNumber: pullRequest.number,
          pullRequestId: pullRequest.id,
          repo: pullRequest.repositoryName
        })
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
