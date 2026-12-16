import { drizzle } from 'drizzle-orm/sql-js'
import { migrate } from 'drizzle-orm/sql-js/migrator'
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js'
import { app } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { createRequire } from 'node:module'

import { openWithRecovery, writeFileAtomically } from './database-file'
import * as schema from './schema'
import { trackWrites } from './write-tracking'

function isCliMode(): boolean {
  return process.env.PULLPANDA_CLI === '1'
}

function getPackageRoot(): string {
  // __dirname is .vite/build/ inside the package
  return path.resolve(__dirname, '..', '..')
}

function getDatabasePath(): string {
  if (isCliMode()) {
    return path.join(app.getPath('userData'), 'pull-panda.db')
  }

  const isDevelopment = !app?.isPackaged

  if (isDevelopment) {
    return path.join(process.cwd(), 'pull-panda.db')
  }

  return path.join(app.getPath('userData'), 'pull-panda.db')
}

function getMigrationsPath(): string {
  if (isCliMode()) {
    return path.join(getPackageRoot(), 'drizzle')
  }

  const isDevelopment = !app?.isPackaged

  if (isDevelopment) {
    return path.join(process.cwd(), 'drizzle')
  }

  // In production, migrations are bundled in the app resources
  return path.join(process.resourcesPath, 'drizzle')
}

export function getWasmPath(): string {
  if (isCliMode()) {
    // Use Node.js module resolution to find sql.js regardless of npm
    // hoisting. sql.js main entry resolves to dist/sql-wasm.js, so
    // the WASM file is in the same directory.
    //
    // Base the require on `__filename` rather than `import.meta.url`: the
    // main process is bundled to CommonJS, where the bundler rewrites
    // `import.meta.url` to `undefined` and `createRequire(undefined)` throws.
    // `__filename` is provided by the CommonJS bundle (the same global
    // `getPackageRoot` relies on) and always points at the bundled file.
    const nodeRequire = createRequire(__filename)
    const sqlJsMain = nodeRequire.resolve('sql.js')

    return path.join(path.dirname(sqlJsMain), 'sql-wasm.wasm')
  }

  const isDevelopment = !app?.isPackaged

  if (isDevelopment) {
    return path.join(
      process.cwd(),
      'node_modules',
      'sql.js',
      'dist',
      'sql-wasm.wasm'
    )
  }

  return path.join(process.resourcesPath, 'sql-wasm.wasm')
}

let database: ReturnType<typeof drizzle> | null = null
let sqliteInstance: SqlJsDatabase | null = null
// Set by every statement that may change data and cleared by a successful
// save, so saves skip the export when nothing was written in between.
let hasUnsavedChanges = false
let openDatabasePath: string | null = null

interface InitializeDatabaseOptions {
  // Tests point this at a temporary directory.
  databasePath?: string
}

export async function initializeDatabase({
  databasePath = getDatabasePath()
}: InitializeDatabaseOptions = {}): Promise<ReturnType<typeof drizzle>> {
  if (database) {
    return database
  }

  const wasmBuffer = fs.readFileSync(getWasmPath())
  const wasmBinary = wasmBuffer.buffer.slice(
    wasmBuffer.byteOffset,
    wasmBuffer.byteOffset + wasmBuffer.byteLength
  ) as ArrayBuffer
  const SQL = await initSqlJs({ wasmBinary })
  const migrationsPath = getMigrationsPath()

  const opened = openWithRecovery(databasePath, {
    onRecovered: (corruptPath, error) => {
      console.error(
        `Could not open the database. Moved it to ${corruptPath} and started with an empty one.`,
        error
      )
    },
    open: (contents) => {
      const instance = contents
        ? new SQL.Database(contents)
        : new SQL.Database()

      trackWrites(instance, () => {
        hasUnsavedChanges = true
      })

      try {
        const drizzleDatabase = drizzle(instance, { schema })

        migrate(drizzleDatabase, { migrationsFolder: migrationsPath })

        return { drizzleDatabase, instance }
      } catch (error) {
        instance.close()

        throw error
      }
    }
  })

  sqliteInstance = opened.instance
  database = opened.drizzleDatabase
  openDatabasePath = databasePath

  return database
}

export function getDatabase() {
  if (!database) {
    throw new Error(
      'Database not initialized. Call initializeDatabase() first.'
    )
  }

  return database
}

export function isDatabaseInitialized(): boolean {
  return database !== null
}

export function saveDatabase(): void {
  if (!sqliteInstance || !openDatabasePath) {
    return
  }

  // Exporting serializes the whole database, which is wasted CPU and disk
  // work when nothing has been written since the last save.
  if (!hasUnsavedChanges) {
    return
  }

  const data = sqliteInstance.export()

  fs.mkdirSync(path.dirname(openDatabasePath), { recursive: true })
  writeFileAtomically(openDatabasePath, data)

  // Statements run synchronously, so nothing can write between the export
  // and this line.
  hasUnsavedChanges = false
}

export function closeDatabase(): void {
  if (sqliteInstance) {
    // A failed save must not stop the app from quitting.
    try {
      saveDatabase()
    } catch (error) {
      console.error('Failed to save the database on close:', error)
    }

    sqliteInstance.close()
    hasUnsavedChanges = false
    sqliteInstance = null
  }

  database = null
  openDatabasePath = null
}
