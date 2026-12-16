import { removeReviewers, requestReviewers } from '@/app/lib/api'
import { pendingFields } from '@/app/lib/mutations/pending-fields'
import {
  isSerialMutationPending,
  runSerialMutation
} from '@/app/lib/mutations/run-serial-mutation'
import type { AppStore } from '@/app/store'
import { pullRequestsActions } from '@/app/store/pull-requests-slice'
import { recentReviewersActions } from '@/app/store/recent-reviewers-slice'
import type {
  PullRequest,
  PullRequestRequestedReviewer
} from '@/types/pull-request'

// The reviewers GitHub has confirmed for each pull request during a burst of
// reviewer changes. Each request sends only the difference between this and
// the reviewers the user wants now.
const confirmedReviewers = new Map<string, PullRequestRequestedReviewer[]>()

interface SetReviewerRequestedParameters {
  pullRequestId: string
  requested: boolean
  reviewer: PullRequestRequestedReviewer
  store: Pick<AppStore, 'dispatch' | 'getState'>
}

/**
 * Requests or removes a reviewer optimistically. Changes to the reviewers of
 * one pull request are sent one at a time, and while one is in flight the
 * clicks that follow collapse into the set of reviewers the user wants, so
 * quick toggles can neither reach GitHub out of order nor undo each other.
 */
export function setReviewerRequested({
  pullRequestId,
  requested,
  reviewer,
  store
}: SetReviewerRequestedParameters): void {
  const pullRequest = findPullRequest(store, pullRequestId)

  if (!pullRequest) {
    return
  }

  const current = pullRequest.requestedReviewers
  const isRequested = current.some(({ login }) => login === reviewer.login)

  if (isRequested === requested) {
    return
  }

  const desired = requested
    ? [...current, reviewer]
    : current.filter(({ login }) => login !== reviewer.login)

  const key = `reviewers:${pullRequestId}`
  const repoFullName = `${pullRequest.repositoryOwner}/${pullRequest.repositoryName}`

  const setReviewers = (requestedReviewers: PullRequestRequestedReviewer[]) =>
    store.dispatch(
      pullRequestsActions.patchPullRequest({
        changes: { requestedReviewers },
        id: pullRequestId
      })
    )

  if (!isSerialMutationPending(key)) {
    confirmedReviewers.set(pullRequestId, current)
  }

  runSerialMutation<PullRequest | null>({
    commit: (updated) => {
      confirmedReviewers.delete(pullRequestId)

      if (updated) {
        setReviewers(updated.requestedReviewers)
      }
    },
    errorMessage: requested
      ? 'Failed to request reviewer'
      : 'Failed to remove reviewer',
    key,
    optimistic: () => {
      setReviewers(desired)

      if (requested) {
        store.dispatch(
          recentReviewersActions.recordUsage({
            avatarUrl: reviewer.avatarUrl,
            login: reviewer.login,
            repoFullName
          })
        )
      }
    },
    pendingFields: [
      pendingFields.pullRequest(pullRequestId, 'requestedReviewers')
    ],
    request: () => sendReviewerChanges(pullRequestId, desired),
    rollback: () => {
      confirmedReviewers.delete(pullRequestId)
      setReviewers(current)
    }
  })
}

function findPullRequest(
  store: Pick<AppStore, 'getState'>,
  pullRequestId: string
): PullRequest | undefined {
  return store
    .getState()
    .pullRequests.items.find((item) => item.id === pullRequestId)
}

function loginsMissingFrom(
  reviewers: PullRequestRequestedReviewer[],
  other: PullRequestRequestedReviewer[]
): string[] {
  const otherLogins = new Set(other.map(({ login }) => login))

  return reviewers
    .map(({ login }) => login)
    .filter((login) => !otherLogins.has(login))
}

// Resolves with the pull request GitHub returns after the last call, or null
// when the reviewers already match and nothing had to be sent.
function sendReviewerChanges(
  pullRequestId: string,
  desired: PullRequestRequestedReviewer[]
): Promise<PullRequest | null> {
  const confirmed = confirmedReviewers.get(pullRequestId) ?? []
  const toAdd = loginsMissingFrom(desired, confirmed)
  const toRemove = loginsMissingFrom(confirmed, desired)

  const remember = (updated: PullRequest) => {
    confirmedReviewers.set(pullRequestId, updated.requestedReviewers)

    return updated
  }

  const add = (): Promise<PullRequest> =>
    requestReviewers({ logins: toAdd, pullRequestId }).then(remember)

  if (toRemove.length === 0) {
    return toAdd.length > 0 ? add() : Promise.resolve(null)
  }

  return removeReviewers({ logins: toRemove, pullRequestId })
    .then(remember)
    .then((removed) => (toAdd.length > 0 ? add() : removed))
}
