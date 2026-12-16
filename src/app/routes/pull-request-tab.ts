const validTabs = ['overview', 'tasks', 'checks', 'files']

/** The tab named in the URL, or `overview` when it is missing or unknown. */
export function getActiveTab(tabFromUrl: string | null): string {
  if (tabFromUrl && validTabs.includes(tabFromUrl)) {
    return tabFromUrl
  }

  return 'overview'
}

export interface VisitedTabs {
  pullRequestId: string | undefined
  tabs: readonly string[]
}

/**
 * Adds the active tab to the tabs visited on this pull request, starting over
 * for a different pull request. Returns `visited` itself when nothing changed,
 * so it can be stored in state without looping.
 */
export function visitTab(
  visited: VisitedTabs,
  pullRequestId: string | undefined,
  activeTab: string
): VisitedTabs {
  if (visited.pullRequestId !== pullRequestId) {
    return { pullRequestId, tabs: [activeTab] }
  }

  if (visited.tabs.includes(activeTab)) {
    return visited
  }

  return { pullRequestId, tabs: [...visited.tabs, activeTab] }
}
