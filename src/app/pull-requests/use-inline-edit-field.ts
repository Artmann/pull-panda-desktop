import { useRef, useState } from 'react'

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
  // Saves of the same field share this key with other edits of that field,
  // so they reach GitHub in order. See `runPullRequestMutation`.
  serialKey: string
}

export function useInlineEditField({
  pullRequest,
  initialDraft,
  buildSave,
  errorMessage,
  serialKey
}: UseInlineEditFieldOptions) {
  const [isEditing, setIsEditing] = useState(false)
  // Set synchronously, unlike the state above, so a blur that fires as the
  // editor unmounts after Enter or Escape cannot save a second time.
  const isEditingRef = useRef(false)
  const [draft, setDraft] = useState('')
  const dispatch = useAppDispatch()
  const isMerged = pullRequest.state === 'MERGED'

  const startEdit = () => {
    if (isMerged) {
      return
    }

    isEditingRef.current = true
    setDraft(initialDraft)
    setIsEditing(true)
  }

  const cancel = () => {
    isEditingRef.current = false
    setIsEditing(false)
    setDraft('')
  }

  const save = () => {
    if (!isEditingRef.current) {
      return
    }

    isEditingRef.current = false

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
        }),
      serialKey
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
