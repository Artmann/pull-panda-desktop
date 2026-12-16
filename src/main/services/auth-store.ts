import { Context, Effect, Layer } from 'effect'

import { clearToken, getTokenPath, loadToken, saveToken } from '../../auth'
import { FileSystemError } from '../api/errors'

// The Effect face of the token store in `src/auth`, which keeps the one
// in-memory copy of the token that sync and the HTTP API read as well.
export class AuthStore extends Context.Tag('main/AuthStore')<
  AuthStore,
  {
    readonly clear: Effect.Effect<void, FileSystemError>
    readonly load: Effect.Effect<string | null, FileSystemError>
    readonly save: (token: string) => Effect.Effect<void, FileSystemError>
  }
>() {}

export const AuthStoreLive: Layer.Layer<AuthStore> = Layer.succeed(AuthStore, {
  clear: Effect.try({
    try: clearToken,
    catch: (cause) =>
      new FileSystemError({
        cause,
        operation: 'clear token',
        path: getTokenPath()
      })
  }),

  load: Effect.sync(loadToken),

  save: (token: string) =>
    Effect.try({
      try: () => saveToken(token),
      catch: (cause) =>
        new FileSystemError({
          cause,
          operation: 'save token',
          path: getTokenPath()
        })
    })
})
