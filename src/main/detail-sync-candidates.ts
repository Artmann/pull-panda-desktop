import { eq } from 'drizzle-orm'

import type { getDatabase } from '../database'
import { pullRequests } from '../database/schema'
import { needsSync, syncPriority, type SyncCandidate } from './needs-sync'

export interface DetailSyncCandidate extends SyncCandidate {
  number: number
  repositoryName: string
  repositoryOwner: string
}

// PRs due for a details sync, most urgent first. When the REST budget is
// nearly spent, only PRs that have never been synced (new ones) go ahead.
// Merged and closed PRs never need a details sync, so only open rows are
// read, and only the columns the decision needs rather than whole rows with
// their bodies.
export function loadDetailSyncCandidates(
  database: ReturnType<typeof getDatabase>,
  activePullRequestIds: Set<string>,
  onlyNew: boolean
): DetailSyncCandidate[] {
  return database
    .select({
      detailsFingerprint: pullRequests.detailsFingerprint,
      detailsSyncedAt: pullRequests.detailsSyncedAt,
      detailsUpdatedAt: pullRequests.detailsUpdatedAt,
      fingerprint: pullRequests.fingerprint,
      id: pullRequests.id,
      number: pullRequests.number,
      repositoryName: pullRequests.repositoryName,
      repositoryOwner: pullRequests.repositoryOwner,
      state: pullRequests.state,
      updatedAt: pullRequests.updatedAt
    })
    .from(pullRequests)
    .where(eq(pullRequests.state, 'OPEN'))
    .all()
    .filter((row) => needsSync(row, activePullRequestIds))
    .filter((row) => !onlyNew || syncPriority(row) === 0)
    .sort((a, b) => syncPriority(a) - syncPriority(b))
}
