import { describe, expect, it } from 'vitest'

import { isWriteStatement } from './write-tracking'

describe('isWriteStatement', () => {
  it('treats queries and transaction control as read-only', () => {
    const statements = [
      'select * from pull_requests',
      '  SELECT 1',
      'begin',
      'commit',
      'rollback',
      'savepoint sp1',
      'release savepoint sp1'
    ]

    expect(statements.map(isWriteStatement)).toEqual(
      statements.map(() => false)
    )
  })

  it('treats everything else as a write', () => {
    const statements = [
      'insert into "pull_requests" ("id") values (?)',
      'update "pull_requests" set "title" = ?',
      'delete from "pull_requests"',
      'CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (id INTEGER)',
      'with doomed as (select 1) delete from pull_requests'
    ]

    expect(statements.map(isWriteStatement)).toEqual(
      statements.map(() => true)
    )
  })
})
