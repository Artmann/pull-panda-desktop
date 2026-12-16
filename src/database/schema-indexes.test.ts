import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { makeInMemoryDatabase } from './__test-helpers__/in-memory-database'

// Queries the sync runs for every comment or every pull request detail load.
// Each must be answered from an index rather than a full table scan.
const hotQueries = [
  {
    index: 'comments_github_id_idx',
    query:
      "UPDATE comments SET github_review_thread_id = 'T' WHERE github_id = 'C'"
  },
  {
    index: 'comment_reactions_pull_request_id_idx',
    query: "SELECT * FROM comment_reactions WHERE pull_request_id = 'PR_1'"
  },
  {
    index: 'comment_reactions_pull_request_id_idx',
    query: "DELETE FROM comment_reactions WHERE pull_request_id = 'PR_1'"
  }
]

describe('schema indexes', () => {
  it.each(hotQueries)('uses $index for: $query', async ({ index, query }) => {
    const database = await makeInMemoryDatabase()
    const plan = database.all<{ detail: string }>(
      sql.raw(`EXPLAIN QUERY PLAN ${query}`)
    )
    const details = plan.map((step) => step.detail)

    expect(details).toEqual([expect.stringContaining(`USING INDEX ${index}`)])
  })
})
