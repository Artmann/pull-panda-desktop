import { Loader2 } from 'lucide-react'
import { memo, type FormEvent, type ReactElement } from 'react'

import type { PullRequest } from '@/types/pull-request'
import type { Comment } from '@/types/pull-request-details'

import { Button } from '@/app/components/ui/button'
import { Textarea } from '@/app/components/ui/textarea'
import { getDraftKeyForReply } from '@/app/store/drafts-slice'

import { usePostComment } from './use-post-comment'

interface CommentReplyProps {
  comment: Comment
  pullRequest: PullRequest
}

export const CommentReply = memo(function CommentReply({
  comment,
  pullRequest
}: CommentReplyProps): ReactElement {
  const isReviewComment = comment.gitHubReviewThreadId !== null
  const reviewCommentId = isReviewComment
    ? (comment.gitHubNumericId ?? undefined)
    : undefined

  const { body, isSubmitting, setBody, submit } = usePostComment({
    draftKey: getDraftKeyForReply(pullRequest.id, comment.gitHubId),
    gitHubReviewThreadId: comment.gitHubReviewThreadId ?? undefined,
    owner: pullRequest.repositoryOwner,
    parentCommentGitHubId: comment.gitHubId,
    pullNumber: pullRequest.number,
    pullRequestId: pullRequest.id,
    repo: pullRequest.repositoryName,
    reviewCommentId
  })

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    submit()
  }

  return (
    <form
      className="flex items-end gap-2 w-full"
      onSubmit={handleSubmit}
    >
      <Textarea
        className="flex-1 border-0 focus:ring-0 focus:border-0 shadow-none resize-none min-h-2 box-border text-xs md:text-xs placeholder:text-xs"
        disabled={isSubmitting}
        onChange={(event) => setBody(event.target.value)}
        placeholder="Reply to comment..."
        value={body}
      />

      <Button
        disabled={!body.trim() || isSubmitting}
        size="sm"
        type="submit"
        variant="ghost"
      >
        {isSubmitting && <Loader2 className="size-3 animate-spin" />}
        {isSubmitting ? 'Posting...' : 'Post'}
      </Button>
    </form>
  )
})
