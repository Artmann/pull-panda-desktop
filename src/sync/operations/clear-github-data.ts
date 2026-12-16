import { Effect } from 'effect'

import {
  checks,
  commentReactions,
  comments,
  commits,
  etags,
  inaccessibleRepositories,
  modifiedFiles,
  pullRequests,
  reviewThreads,
  reviews,
  syncState
} from '../../database/schema'
import { Database } from '../services/database'
import { clearHeadShaCache } from './sync-checks'

// Deletes everything synced from GitHub for the signed-in account: pull
// requests and their children, ETags (a 304 for the next account would
// otherwise skip data it never received), the inaccessible-repository list,
// the record of when the list last synced and the in-memory head SHA cache.
// Per-pull-request flags such as `hiddenAt` go with the rows; they belong to
// the account that signed out. App settings
// and connected repository folders live outside the database and stay.
export const clearGitHubData = Effect.gen(function* () {
  const database = yield* Database

  yield* database.use('clearGitHubData', (db) => {
    db.delete(commentReactions).run()
    db.delete(comments).run()
    db.delete(reviewThreads).run()
    db.delete(reviews).run()
    db.delete(checks).run()
    db.delete(commits).run()
    db.delete(modifiedFiles).run()
    db.delete(etags).run()
    db.delete(inaccessibleRepositories).run()
    db.delete(pullRequests).run()
    db.delete(syncState).run()
  })

  yield* Effect.sync(clearHeadShaCache)
  yield* Effect.logInfo('Cleared all GitHub data after sign-out')
})
