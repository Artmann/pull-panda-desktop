import { describe, expect, it } from 'vitest'

import { createCommentFixture } from '@/app/pull-requests/tasks/__test-helpers__/factories'

import reducer, { commentsActions } from './comments-slice'

describe('commentsActions.replaceComment', () => {
  it('swaps the optimistic placeholder for the real comment in place', () => {
    const before = createCommentFixture({ id: 'comment-1' })
    const placeholder = createCommentFixture({ id: 'temp-1' })
    const after = createCommentFixture({ id: 'comment-2' })
    const real = createCommentFixture({ id: 'comment-3' })

    const state = reducer(
      { items: [before, placeholder, after] },
      commentsActions.replaceComment({ comment: real, tempId: 'temp-1' })
    )

    expect(state).toEqual({ items: [before, real, after] })
  })

  it('does not duplicate a comment that sync already delivered', () => {
    const placeholder = createCommentFixture({ id: 'temp-1' })
    const real = createCommentFixture({ id: 'comment-3' })

    const state = reducer(
      { items: [real, placeholder] },
      commentsActions.replaceComment({ comment: real, tempId: 'temp-1' })
    )

    expect(state).toEqual({ items: [real] })
  })

  it('keeps the real comment when a later sync replaces the pull request comments', () => {
    const placeholder = createCommentFixture({
      id: 'temp-1',
      pullRequestId: 'pr-1'
    })
    const real = createCommentFixture({
      id: 'comment-3',
      pullRequestId: 'pr-1'
    })

    const replaced = reducer(
      { items: [placeholder] },
      commentsActions.replaceComment({ comment: real, tempId: 'temp-1' })
    )

    const synced = reducer(
      replaced,
      commentsActions.setForPullRequest({
        items: [real],
        pullRequestId: 'pr-1'
      })
    )

    expect(synced).toEqual({ items: [real] })
  })
})

describe('commentsActions.setForPullRequest', () => {
  it('keeps the state when a sync delivers the same comments', () => {
    const comment = createCommentFixture({
      id: 'comment-1',
      pullRequestId: 'pr-1'
    })
    const placeholder = createCommentFixture({
      id: 'temp-1',
      pullRequestId: 'pr-1'
    })
    const state = { items: [comment, placeholder] }

    const next = reducer(
      state,
      commentsActions.setForPullRequest({
        items: [{ ...comment, syncedAt: '2030-01-01T00:00:00Z' }],
        pullRequestId: 'pr-1'
      })
    )

    expect(next).toBe(state)
  })
})
