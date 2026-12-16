import { useRef, useState } from 'react'

import { createComment, syncPullRequestDetails } from '@/app/lib/api'
import { runOptimisticMutation } from '@/app/lib/mutations/run-optimistic-mutation'
import { useAuth } from '@/app/lib/store/authContext'
import {
  commentsActions,
  createOptimisticComment
} from '@/app/store/comments-slice'
import { useAppDispatch } from '@/app/store/hooks'
import { useDraft } from '@/app/store/use-draft'

interface PostCommentOptions {
  draftKey: string
  gitHubReviewThreadId?: string
  owner: string
  parentCommentGitHubId?: string
  pullNumber: number
  pullRequestId: string
  repo: string
  reviewCommentId?: number
}

interface PostComment {
  body: string
  isSubmitting: boolean
  setBody: (value: string) => void
  submit: () => void
}

// Posts a comment from a draft: shows an optimistic placeholder straight away,
// swaps it for the server's comment on success, and on failure removes it and
// puts the typed text back so nothing is lost.
export function usePostComment(options: PostCommentOptions): PostComment {
  const { body, clearDraft, setBody } = useDraft(options.draftKey)
  const [isSubmitting, setIsSubmitting] = useState(false)

  // State updates land on the next render, so a fast second submit (for
  // example Ctrl+Enter twice) would still see `isSubmitting` as false.
  const isSubmittingRef = useRef(false)

  const dispatch = useAppDispatch()
  const { user } = useAuth()

  const submit = () => {
    const trimmedBody = body.trim()

    if (!trimmedBody || !user || isSubmittingRef.current) {
      return
    }

    const originalBody = body
    const { pullRequestId } = options

    const optimisticComment = createOptimisticComment({
      body: trimmedBody,
      gitHubReviewThreadId: options.gitHubReviewThreadId,
      parentCommentGitHubId: options.parentCommentGitHubId,
      pullRequestId,
      userAvatarUrl: user.avatar_url,
      userLogin: user.login
    })

    isSubmittingRef.current = true
    setIsSubmitting(true)

    runOptimisticMutation({
      optimistic: () => {
        dispatch(
          commentsActions.addComment({
            comment: optimisticComment,
            pullRequestId
          })
        )

        clearDraft()
      },
      request: () =>
        createComment({
          body: trimmedBody,
          owner: options.owner,
          pullNumber: options.pullNumber,
          repo: options.repo,
          reviewCommentId: options.reviewCommentId
        }),
      commit: (comment) => {
        dispatch(
          commentsActions.replaceComment({
            comment,
            tempId: optimisticComment.id
          })
        )

        // Refresh the rest of the pull request (counts, threads) in the
        // background; the comment itself is already in place.
        syncPullRequestDetails(pullRequestId).catch((error: unknown) => {
          console.error('Failed to sync pull request after commenting:', error)
        })
      },
      rollback: () => {
        dispatch(
          commentsActions.removeComment({
            commentId: optimisticComment.id,
            pullRequestId
          })
        )

        setBody(originalBody)
      },
      settled: () => {
        isSubmittingRef.current = false
        setIsSubmitting(false)
      },
      errorMessage: 'Failed to post comment. Your text has been kept.'
    })
  }

  return { body, isSubmitting, setBody, submit }
}
