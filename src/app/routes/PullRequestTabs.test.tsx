/**
 * @vitest-environment jsdom
 */
import { configureStore } from '@reduxjs/toolkit'
import { cleanup, render, screen } from '@testing-library/react'
import { type ReactElement } from 'react'
import { Provider } from 'react-redux'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { createMockPullRequest } from '@/app/pull-requests/__test-helpers__/pull-request-fixtures'
import { installObserverStubs } from '@/app/pull-requests/__test-helpers__/test-utils'
import checksReducer from '@/app/store/checks-slice'
import modifiedFilesReducer from '@/app/store/modified-files-slice'

import { PullRequestTabs } from './PullRequestTabs'

vi.mock('../pull-requests/ChecksView', () => ({
  ChecksView: () => <p>checks view</p>
}))
vi.mock('../pull-requests/FilesView', () => ({
  FilesView: () => <p>files view</p>
}))
vi.mock('../pull-requests/Overview', () => ({
  Overview: () => <p>overview view</p>
}))
vi.mock('../pull-requests/tasks/TasksTab', () => ({
  TasksTab: () => <p>tasks view</p>
}))
vi.mock('../pull-requests/tasks/use-derived-tasks', () => ({
  useDerivedTaskGroups: (): unknown[] => []
}))

function createStore() {
  return configureStore({
    reducer: { checks: checksReducer, modifiedFiles: modifiedFilesReducer }
  })
}

function renderTabs(activeTab: string, id = 'pr-1') {
  const store = createStore()
  const pullRequest = createMockPullRequest({ id })
  const tabs = (tab: string, pullRequestId: string): ReactElement => (
    <PullRequestTabs
      activeTab={tab}
      id={pullRequestId}
      onTabChange={() => undefined}
      pullRequest={pullRequest}
    />
  )
  const result = render(tabs(activeTab, id), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>
  })

  return {
    show: (tab: string, pullRequestId = id) => {
      result.rerender(tabs(tab, pullRequestId))
    }
  }
}

function renderedViews(): string[] {
  return screen.queryAllByText(/ view$/).map((element) => element.textContent)
}

describe('PullRequestTabs', () => {
  beforeAll(() => {
    installObserverStubs()
  })

  afterEach(() => {
    cleanup()
  })

  it('only mounts the tab that is open', () => {
    renderTabs('overview')

    expect(renderedViews()).toEqual(['overview view'])
  })

  it('keeps a visited tab mounted after switching away from it', () => {
    const { show } = renderTabs('files')

    show('overview')

    expect(renderedViews()).toEqual(['overview view', 'files view'])
  })

  it('starts over when a different pull request opens', () => {
    const { show } = renderTabs('files')

    show('overview')
    show('overview', 'pr-2')

    expect(renderedViews()).toEqual(['overview view'])
  })
})
