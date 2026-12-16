import { describe, expect, it } from 'vitest'

import { createMergeOptions } from '@/app/pull-requests/tasks/__test-helpers__/factories'

import reducer, {
  mergeOptionsActions,
  selectMergeOptions,
  selectMergeOptionsEntry
} from './merge-options-slice'

describe('merge options slice', () => {
  it('reads options that were never requested as loading', () => {
    const state = { mergeOptions: reducer(undefined, { type: 'init' }) }

    expect(selectMergeOptionsEntry(state, 'pr-1')).toEqual({
      status: 'loading'
    })
    expect(selectMergeOptions(state, 'pr-1')).toEqual(null)
  })

  it('stores loaded options as ready', () => {
    const options = createMergeOptions()

    const state = reducer(
      {},
      mergeOptionsActions.setForPullRequest({ options, pullRequestId: 'pr-1' })
    )

    expect(state).toEqual({ 'pr-1': { options, status: 'ready' } })
    expect(selectMergeOptions({ mergeOptions: state }, 'pr-1')).toEqual(options)
  })

  it('stores a failure when there is nothing to show yet', () => {
    const state = reducer(
      { 'pr-1': { status: 'loading' } },
      mergeOptionsActions.setErrorForPullRequest({
        message: 'GitHub is unavailable.',
        pullRequestId: 'pr-1'
      })
    )

    expect(state).toEqual({
      'pr-1': { message: 'GitHub is unavailable.', status: 'error' }
    })
  })

  it('keeps loaded options when a refresh fails', () => {
    const options = createMergeOptions()

    const state = reducer(
      { 'pr-1': { options, status: 'ready' } },
      mergeOptionsActions.setErrorForPullRequest({
        message: 'GitHub is unavailable.',
        pullRequestId: 'pr-1'
      })
    )

    expect(state).toEqual({ 'pr-1': { options, status: 'ready' } })
  })

  it('goes back to loading when cleared', () => {
    const state = reducer(
      { 'pr-1': { message: 'GitHub is unavailable.', status: 'error' } },
      mergeOptionsActions.clearForPullRequest('pr-1')
    )

    expect(state).toEqual({ 'pr-1': { status: 'loading' } })
  })
})
