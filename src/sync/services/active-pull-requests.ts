// Pull requests opened in this session are polled for check updates. An entry
// stops being polled once the pull request is merged or closed, or once
// nobody has looked at it for a while.

export const activePullRequestTtlMs = 30 * 60_000

export interface ActivePullRequest {
  hasRunningChecks: boolean
  id: string
  lastSyncedAt: number
  lastViewedAt: number
}

interface Intervals {
  background: number
  foreground: number
}

interface PlanInput {
  activePullRequests: ReadonlyMap<string, ActivePullRequest>
  focusedPullRequestId: string | null
  intervals: { withRunningChecks: Intervals; withoutRunningChecks: Intervals }
  isWindowFocused: boolean
  now: number
}

interface ActiveChecksPlan {
  // Entries whose check interval has elapsed.
  dueIds: string[]
  // Entries nobody has viewed within the time-to-live.
  expiredIds: string[]
}

export function planActiveChecksSync(input: PlanInput): ActiveChecksPlan {
  const dueIds: string[] = []
  const expiredIds: string[] = []

  for (const [id, activePullRequest] of input.activePullRequests) {
    // The focused pull request syncs its checks as part of its details sync.
    if (id === input.focusedPullRequestId) {
      continue
    }

    if (input.now - activePullRequest.lastViewedAt > activePullRequestTtlMs) {
      expiredIds.push(id)
      continue
    }

    const intervals = activePullRequest.hasRunningChecks
      ? input.intervals.withRunningChecks
      : input.intervals.withoutRunningChecks
    const interval = input.isWindowFocused
      ? intervals.foreground
      : intervals.background

    if (input.now - activePullRequest.lastSyncedAt >= interval) {
      dueIds.push(id)
    }
  }

  return { dueIds, expiredIds }
}

export function isFinishedState(state: string): boolean {
  return state === 'CLOSED' || state === 'MERGED'
}
