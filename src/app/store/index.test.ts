import { describe, expect, it } from 'vitest'

import { createPullRequest } from '@/app/pull-requests/tasks/__test-helpers__/factories'

import { connectedReposActions } from './connected-repos-slice'
import { draftsActions } from './drafts-slice'
import { createStore } from '.'
import { signedOut } from './signed-out'
import { pullRequestsActions } from './pull-requests-slice'
import { recentReviewersActions } from './recent-reviewers-slice'

describe('signedOut', () => {
  it('drops GitHub data but keeps connected repositories and drafts', () => {
    const store = createStore()
    const emptyState = store.getState()

    store.dispatch(pullRequestsActions.setItems([createPullRequest()]))
    store.dispatch(
      recentReviewersActions.recordUsage({
        avatarUrl: 'https://example.com/octocat.png',
        login: 'octocat',
        repoFullName: 'acme/app'
      })
    )
    store.dispatch(connectedReposActions.setAll({ 'acme/app': 'C:/code/app' }))
    store.dispatch(draftsActions.setDraft({ body: 'Looks good', key: 'pr-1' }))

    const signedInState = store.getState()

    store.dispatch(signedOut())

    expect(store.getState()).toEqual({
      ...emptyState,
      connectedRepos: signedInState.connectedRepos,
      drafts: { 'pr-1': 'Looks good' },
      syncStatus: { kind: 'signedOut' }
    })
  })
})
