import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
  Comment,
  NewComment,
  NewReviewThread,
  ReviewThread
} from '../../database/schema'
import {
  hasLocalWriteSince,
  keepLocallyEditedBody,
  keepLocallyWrittenResolution,
  localWriteKeys,
  trackLocalWrite,
  withoutLocallyWrittenColumns
} from './local-writes'

describe('local writes', () => {
  it('reports nothing for a record that was never edited', () => {
    expect(hasLocalWriteSince('never-edited', 0)).toEqual(false)
  })

  it('reports an edit while it is still running', async () => {
    let duringEdit: boolean | null = null

    await Effect.runPromise(
      trackLocalWrite(
        ['running'],
        Effect.sync(() => {
          duringEdit = hasLocalWriteSince('running', Date.now() + 1000)
        })
      )
    )

    expect(duringEdit).toEqual(true)
  })

  it('reports an edit that finished after the given time, and none before it', async () => {
    const before = Date.now()

    await Effect.runPromise(trackLocalWrite(['finished'], Effect.void))

    expect(hasLocalWriteSince('finished', before)).toEqual(true)
    expect(hasLocalWriteSince('finished', Date.now() + 1000)).toEqual(false)
  })

  it('keeps the stored comment body only when it was edited after the fetch', async () => {
    const fetchedAt = Date.now()
    const existing = { body: 'Edited', bodyHtml: '<p>Edited</p>' } as Comment
    const edited = {
      body: 'Fetched',
      bodyHtml: null,
      gitHubId: 'IC_1'
    } as NewComment
    const untouched = { ...edited, gitHubId: 'IC_2' }

    await Effect.runPromise(
      trackLocalWrite([localWriteKeys.comment('IC_1')], Effect.void)
    )

    expect(keepLocallyEditedBody(edited, existing, fetchedAt)).toEqual({
      ...edited,
      body: 'Edited',
      bodyHtml: '<p>Edited</p>'
    })
    expect(keepLocallyEditedBody(untouched, existing, fetchedAt)).toEqual(
      untouched
    )
  })

  it('finishes the edit when it fails', async () => {
    await Effect.runPromiseExit(
      trackLocalWrite(['failing'], Effect.fail('boom'))
    )

    expect(hasLocalWriteSince('failing', Date.now() + 1000)).toEqual(false)
  })

  it('keeps only the pull request fields edited after the fetch', async () => {
    const fetchedAt = Date.now()

    await Effect.runPromise(
      trackLocalWrite(
        [localWriteKeys.pullRequest('PR_1', 'state')],
        Effect.sync(() => {
          // A sync that sent its request before the close finished.
          expect(
            withoutLocallyWrittenColumns(
              {
                body: 'Fetched body',
                closedAt: null,
                isDraft: false,
                mergedAt: null,
                state: 'OPEN',
                title: 'Fetched title'
              },
              'PR_1',
              fetchedAt
            )
          ).toEqual({
            body: 'Fetched body',
            isDraft: false,
            title: 'Fetched title'
          })
        })
      )
    )

    expect(
      withoutLocallyWrittenColumns({ state: 'OPEN' }, 'PR_2', fetchedAt)
    ).toEqual({ state: 'OPEN' })
  })

  it('lets a sync fetched after the edit finished write every field', async () => {
    await Effect.runPromise(
      trackLocalWrite(
        [
          localWriteKeys.pullRequest('PR_3', 'title'),
          localWriteKeys.pullRequest('PR_3', 'requestedReviewers')
        ],
        Effect.void
      )
    )

    const fetchedAt = Date.now() + 1

    expect(
      withoutLocallyWrittenColumns(
        { requestedReviewers: '[]', title: 'Fetched' },
        'PR_3',
        fetchedAt
      )
    ).toEqual({ requestedReviewers: '[]', title: 'Fetched' })
  })

  it('keeps the stored thread resolution only when it changed after the fetch', async () => {
    const fetchedAt = Date.now()
    const existing = {
      isResolved: true,
      resolvedByLogin: 'octocat'
    } as ReviewThread
    const fetched = {
      gitHubId: 'RT_1',
      isResolved: false,
      resolvedByLogin: null
    } as NewReviewThread
    const untouched = { ...fetched, gitHubId: 'RT_2' }

    await Effect.runPromise(
      trackLocalWrite(
        [localWriteKeys.reviewThreadResolution('RT_1')],
        Effect.void
      )
    )

    expect(keepLocallyWrittenResolution(fetched, existing, fetchedAt)).toEqual({
      ...fetched,
      isResolved: true,
      resolvedByLogin: 'octocat'
    })
    expect(
      keepLocallyWrittenResolution(untouched, existing, fetchedAt)
    ).toEqual(untouched)
  })
})
