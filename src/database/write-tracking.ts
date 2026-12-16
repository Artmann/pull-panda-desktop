import type { Database } from 'sql.js'

// Statements that never change stored data. Anything else counts as a write,
// so a statement this misjudges costs at most one extra save, never a lost one.
const readOnlyStatement =
  /^\s*(?:begin|commit|end|explain|release|rollback|savepoint|select)\b/i

export function isWriteStatement(sql: string): boolean {
  return !readOnlyStatement.test(sql)
}

// Calls `onWrite` whenever a statement that may change data is run through
// the instance. Drizzle (queries and migrations) prepares every statement, so
// wrapping `prepare`, `exec` and `run` sees all of them.
export function trackWrites(instance: Database, onWrite: () => void): void {
  const exec = instance.exec.bind(instance)
  const prepare = instance.prepare.bind(instance)
  const run = instance.run.bind(instance)

  instance.exec = (sql, params) => {
    if (isWriteStatement(sql)) {
      onWrite()
    }

    return exec(sql, params)
  }

  instance.prepare = (sql, params) => {
    if (isWriteStatement(sql)) {
      onWrite()
    }

    return prepare(sql, params)
  }

  instance.run = (sql, params) => {
    if (isWriteStatement(sql)) {
      onWrite()
    }

    return run(sql, params)
  }
}
