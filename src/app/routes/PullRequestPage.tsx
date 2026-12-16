import { ArrowLeft } from 'lucide-react'
import { Fragment, useCallback, useRef, type ReactElement } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'

import { Button } from '@/app/components/ui/button'
import { Skeleton } from '@/app/components/ui/skeleton'
import { usePullRequestNavigation } from '@/app/pull-requests/PullRequestNavigationProvider'
import { useAppDispatch, useAppSelector } from '@/app/store/hooks'
import { mergeDrawerActions } from '@/app/store/merge-drawer-slice'

import { MergeDrawer } from '../pull-requests/MergeDrawer'
import { PullRequestHeader } from '../pull-requests/PullRequestHeader'
import { ReviewDrawer } from '../pull-requests/ReviewDrawer'
import { getActiveTab } from './pull-request-tab'
import { PullRequestTabs } from './PullRequestTabs'
import {
  useScrollContainerRegistration,
  useScrollRestoration
} from './use-pull-request-scroll'
import {
  useMergeOptionsPolling,
  usePendingReviewHydration,
  usePullRequestFocus
} from './use-pull-request-sync'

function PullRequestNotFound(): ReactElement {
  return (
    <div className="w-full max-w-wide mx-auto px-6 py-8">
      <Link to="/">
        <Button
          variant="ghost"
          size="sm"
          className="mb-4"
        >
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
      </Link>

      <div className="text-center text-muted-foreground py-12">
        <p>Pull request not found.</p>
      </div>
    </div>
  )
}

// A restored route can point at a pull request the first sync hasn't loaded
// yet, so this stands in until the list has synced.
function PullRequestLoading(): ReactElement {
  return (
    <div
      aria-busy
      aria-label="Loading pull request"
      className="w-full max-w-wide mx-auto flex flex-col gap-4 px-6 py-8"
      role="status"
    >
      <Skeleton className="h-4 w-40" />

      <Skeleton className="h-7 w-3/5" />

      <Skeleton className="h-4 w-2/5" />

      <Skeleton className="mt-4 h-48 w-full" />
    </div>
  )
}

function PullRequestMissing(): ReactElement {
  const listSynced = useAppSelector((state) => state.pullRequests.listSynced)

  return listSynced ? <PullRequestNotFound /> : <PullRequestLoading />
}

export function PullRequestPage(): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)

  const { id } = useParams<{ id: string }>()

  const pullRequest = useAppSelector((state) =>
    state.pullRequests.items.find((pr) => pr.id === id)
  )

  // The footer action bar opens the merge drawer, so the flag lives in the
  // store; opening it also re-runs the merge options fetch below.
  const isMergeDrawerOpen = useAppSelector(
    (state) => state.mergeDrawer.openForPullRequestId === id
  )

  const dispatch = useAppDispatch()
  const [searchParams] = useSearchParams()
  const navigation = usePullRequestNavigation()

  const activeTab = getActiveTab(searchParams.get('tab'))

  usePullRequestFocus(id)
  usePendingReviewHydration(pullRequest)
  const mergeOptionsPolling = useMergeOptionsPolling(
    pullRequest,
    isMergeDrawerOpen
  )

  useScrollContainerRegistration(containerRef, navigation)

  useScrollRestoration(containerRef, navigation, id, activeTab)

  const handleTabChange = useCallback(
    (tabId: string) => {
      if (!id) {
        return
      }

      navigation.setActiveTab(id, tabId)
    },
    [id, navigation]
  )

  if (!pullRequest) {
    return <PullRequestMissing />
  }

  return (
    <div
      className="w-full max-w-wide mx-auto"
      ref={containerRef}
    >
      {/* React hoists this into <head> and drops it on unmount, so the window
          title falls back to "Pull Panda" when you leave the pull request. */}
      <title>{`${pullRequest.repositoryOwner}/${pullRequest.repositoryName}`}</title>

      {/* Keyed by pull request so local state such as an open title or
          description editor, an edited commit message, or expanded file
          diffs never follows you to the next pull request. */}
      <Fragment key={pullRequest.id}>
        <PullRequestHeader
          onSelectTab={handleTabChange}
          pullRequest={pullRequest}
        />

        <MergeDrawer
          onClose={() => dispatch(mergeDrawerActions.close())}
          onRetryMergeOptions={mergeOptionsPolling.retry}
          open={isMergeDrawerOpen}
          pullRequest={pullRequest}
        />

        <ReviewDrawer pullRequest={pullRequest} />

        <PullRequestTabs
          activeTab={activeTab}
          id={id}
          onTabChange={handleTabChange}
          pullRequest={pullRequest}
        />
      </Fragment>
    </div>
  )
}
