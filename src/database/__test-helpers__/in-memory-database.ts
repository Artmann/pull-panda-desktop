import { createRequire } from 'node:module'
import path from 'node:path'

import { drizzle } from 'drizzle-orm/sql-js'
import { migrate } from 'drizzle-orm/sql-js/migrator'
import initSqlJs from 'sql.js'

import * as schema from '../schema'

export type InMemoryDatabase = ReturnType<typeof drizzle<typeof schema>>

const require = createRequire(import.meta.url)

export const migrationsFolder = path.join(process.cwd(), 'drizzle')

export const loadSqlJs = () => {
  const sqlJsMain = require.resolve('sql.js')
  const wasmPath = path.join(path.dirname(sqlJsMain), 'sql-wasm.wasm')

  return initSqlJs({ locateFile: () => wasmPath })
}

// A real SQLite database in memory with every migration applied, for tests
// that need actual SQL behaviour (constraints, indexes, transactions).
export async function makeInMemoryDatabase(): Promise<InMemoryDatabase> {
  const SQL = await loadSqlJs()
  const database = drizzle(new SQL.Database(), { schema })

  migrate(database, { migrationsFolder })

  return database
}
