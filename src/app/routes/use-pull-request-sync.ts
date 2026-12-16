import { useCallback, useEffect, useState } from 'react'

import {
  clearFocusedPullRequest,
  getMergeOptions,
  getPendingReview,
  markPullRequestActive,
  setFocusedPullRequest
} from '@/app/lib/api'
import { useAppDispatch, useAppSelector } from '@/app/store/hooks'
import {
  mergeOptionsActions,
  selectMergeOptions
} from '@/app/store/merge-options-slice'
import { pendingReviewsActions } from '@/app/store/pending-reviews-slice'
import type { PullRequest } from '@/types/pull-request'

/** Tells the main process which pull request is open so it syncs it first. */
export function usePullRequestFocus(id: string | undefined): void {
  useEffect(
    function activatePullRequest() {
      if (!id) {
        return
      }

      markPullRequestActive(id).catch((error: unknown) => {
        // Only affects sync priority, so there is nothing to show the user.
        console.error('Failed to mark the pull request as active:', error)
      })
    },
    [id]
  )

  useEffect(
    function focusPullRequest() {
      if (!id) {
        return
      }

      setFocusedPullRequest(id).catch(() => {
        // Best-effort focus signal; missing it just means slower refresh.
      })

      return () => {
        clearFocusedPullRequest().catch(() => {
          // Best-effort.
        })
      }
    },
    [id]
  )
}

/** Loads the viewer's pending review for the pull request into the store. */
export function usePendingReviewHydration(
  pullRequest: PullRequest | undefined
): void {
  const dispatch = useAppDispatch()

  useEffect(
    function hydratePendingReview() {
      if (!pullRequest) {
        return
      }

      let cancelled = false

      getPendingReview({
        owner: pullRequest.repositoryOwner,
        pullNumber: pullRequest.number,
        repo: pullRequest.repositoryName
      })
        .then((review) => {
          if (cancelled || !review) {
            return
          }

          dispatch(
            pendingReviewsActions.setReview({
              pullRequestId: pullRequest.id,
              review: {
                ...review,
                isCollapsed: false,
                pullRequestId: pullRequest.id
              }
            })
          )
        })
        .catch(() => {
          // Best-effort hydration; the focused sync will reconcile state.
        })

      return () => {
        cancelled = true
      }
    },
    [
      dispatch,
      pullRequest?.id,
      pullRequest?.number,
      pullRequest?.repositoryName,
      pullRequest?.repositoryOwner
    ]
  )
}

const mergeOptionsRetryDelays = {
  failureBase: 3000,
  failureMaximum: 60000,
  mergeabilityPending: 3000,
  waitingToMerge: 15000
}

/** How long to wait before the next attempt after `failureCount` failures. */
export function getMergeOptionsBackoff(failureCount: number): number {
  const { failureBase, failureMaximum } = mergeOptionsRetryDelays

  return Math.min(failureBase * 2 ** (failureCount - 1), failureMaximum)
}

interface MergeOptionsPolling {
  // Fetches right away, cancelling any scheduled attempt.
  retry: () => void
}

/**
 * Fetches merge options for an open pull request, retrying while GitHub is
 * still computing mergeability, and refreshing every so often while it is in a
 * merge queue or set to auto-merge, so the queue position stays current.
 * Failures are stored so the drawer can say so, and retried with backoff.
 * Opening the merge drawer fetches them again.
 */
export function useMergeOptionsPolling(
  pullRequest: PullRequest | undefined,
  isMergeDrawerOpen: boolean
): MergeOptionsPolling {
  const dispatch = useAppDispatch()

  // Bumped by `retry` to restart the polling below immediately.
  const [retryCount, setRetryCount] = useState(0)

  // Restarts the polling below when the reader queues the pull request or turns
  // on auto-merge from the drawer.
  const isWaitingToMerge = useAppSelector((state) => {
    const options = pullRequest
      ? selectMergeOptions(state, pullRequest.id)
      : null

    return Boolean(options?.mergeQueueEntry ?? options?.autoMergeRequest)
  })

  useEffect(
    function fetchMergeOptions() {
      if (!pullRequest || pullRequest.state !== 'OPEN') {
        return
      }

      let cancelled = false
      let failureCount = 0
      let retryTimeout: ReturnType<typeof setTimeout> | null = null

      const fetch = () => {
        getMergeOptions(pullRequest.id)
          .then((options) => {
            if (cancelled) {
              return
            }

            failureCount = 0

            dispatch(
              mergeOptionsActions.setForPullRequest({
                options,
                pullRequestId: pullRequest.id
              })
            )

            if (options.mergeable === null) {
              retryTimeout = setTimeout(
                fetch,
                mergeOptionsRetryDelays.mergeabilityPending
              )
            } else if (options.mergeQueueEntry || options.autoMergeRequest) {
              retryTimeout = setTimeout(
                fetch,
                mergeOptionsRetryDelays.waitingToMerge
              )
            }
          })
          .catch((error: unknown) => {
            if (cancelled) {
              return
            }

            failureCount += 1

            dispatch(
              mergeOptionsActions.setErrorForPullRequest({
                message:
                  error instanceof Error && error.message
                    ? error.message
                    : 'Could not load merge options.',
                pullRequestId: pullRequest.id
              })
            )

            retryTimeout = setTimeout(
              fetch,
              getMergeOptionsBackoff(failureCount)
            )
          })
      }

      fetch()

      return () => {
        cancelled = true

        if (retryTimeout !== null) {
          clearTimeout(retryTimeout)
        }
      }
    },
    [
      dispatch,
      isMergeDrawerOpen,
      isWaitingToMerge,
      pullRequest?.id,
      pullRequest?.state,
      retryCount
    ]
  )

  const pullRequestId = pullRequest?.id

  const retry = useCallback(() => {
    if (pullRequestId) {
      dispatch(mergeOptionsActions.clearForPullRequest(pullRequestId))
    }

    setRetryCount((count) => count + 1)
  }, [dispatch, pullRequestId])

  return { retry }
}
