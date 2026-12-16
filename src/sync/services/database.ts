import { Context, Effect, Layer } from 'effect'

import { getDatabase, isDatabaseInitialized } from '../../database'
import { DatabaseNotInitializedError, DatabaseQueryError } from '../errors'

type DrizzleDb = ReturnType<typeof getDatabase>

export class Database extends Context.Tag('sync/Database')<
  Database,
  {
    readonly use: <A>(
      operation: string,
      fn: (db: DrizzleDb) => A
    ) => Effect.Effect<A, DatabaseQueryError | DatabaseNotInitializedError>
  }
>() {}

export const DatabaseLive: Layer.Layer<Database> = Layer.succeed(Database, {
  use: <A>(operation: string, fn: (db: DrizzleDb) => A) =>
    Effect.suspend(
      (): Effect.Effect<
        A,
        DatabaseQueryError | DatabaseNotInitializedError
      > => {
        if (!isDatabaseInitialized()) {
          return Effect.fail(new DatabaseNotInitializedError({ operation }))
        }

        return Effect.try({
          // Each `use` is one unit of work: its statements (a delete across
          // every table, a reconcile's upserts and soft-deletes) commit
          // together, or roll back together when one of them throws. sql.js
          // has a single connection, so `fn` keeps using `db` directly.
          try: () => {
            const db = getDatabase()

            return db.transaction(() => fn(db))
          },
          catch: (cause) => new DatabaseQueryError({ operation, cause })
        })
      }
    ).pipe(
      Effect.withSpan(`db.${operation}`, {
        kind: 'client',
        attributes: { 'db.operation': operation }
      })
    )
})
