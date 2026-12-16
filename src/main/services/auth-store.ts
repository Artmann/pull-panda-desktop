import { Context, Effect, Layer } from 'effect'
import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

import { FileSystemError } from '../api/errors'

// Owner read and write only. This matters most for the plain-text fallback
// (Linux without a keyring), where file permissions are the only protection.
const privateFileMode = 0o600

function getEncryptedPath(): string {
  return path.join(app.getPath('userData'), 'github-token.enc')
}

function getPlainPath(): string {
  return path.join(app.getPath('userData'), 'github-token.txt')
}

function writePrivateFile(filePath: string, contents: string | Buffer): void {
  fs.writeFileSync(filePath, contents, { mode: privateFileMode })

  // `mode` only applies when the file is created, so tighten an existing one.
  fs.chmodSync(filePath, privateFileMode)
}

// Older versions wrote the plain-text token readable by other users.
function restrictExistingFile(filePath: string): void {
  try {
    fs.chmodSync(filePath, privateFileMode)
  } catch (error) {
    console.warn('Could not restrict token file permissions:', error)
  }
}

export class AuthStore extends Context.Tag('main/AuthStore')<
  AuthStore,
  {
    readonly clear: Effect.Effect<void, FileSystemError>
    readonly load: Effect.Effect<string | null, FileSystemError>
    readonly save: (token: string) => Effect.Effect<void, FileSystemError>
  }
>() {}

export const AuthStoreLive: Layer.Layer<AuthStore> = Layer.succeed(AuthStore, {
  load: Effect.suspend((): Effect.Effect<string | null, FileSystemError> => {
    if (safeStorage.isEncryptionAvailable()) {
      const encryptedPath = getEncryptedPath()

      if (fs.existsSync(encryptedPath)) {
        return Effect.try({
          try: () => {
            const encrypted = fs.readFileSync(encryptedPath)

            return safeStorage.decryptString(encrypted)
          },
          catch: () => null as string | null
        }).pipe(Effect.catchAll(() => Effect.succeed<string | null>(null)))
      }
    }

    const plainPath = getPlainPath()

    if (fs.existsSync(plainPath)) {
      restrictExistingFile(plainPath)

      return Effect.try({
        try: () => fs.readFileSync(plainPath, 'utf-8').trim(),
        catch: () => null as string | null
      }).pipe(Effect.catchAll(() => Effect.succeed<string | null>(null)))
    }

    return Effect.succeed(null)
  }),

  save: (token: string) =>
    Effect.try({
      try: () => {
        if (safeStorage.isEncryptionAvailable()) {
          const encrypted = safeStorage.encryptString(token)

          writePrivateFile(getEncryptedPath(), encrypted)

          const plainPath = getPlainPath()

          if (fs.existsSync(plainPath)) {
            fs.unlinkSync(plainPath)
          }

          return
        }

        console.warn('safeStorage not available, storing token in plain text')
        writePrivateFile(getPlainPath(), token)
      },
      catch: (cause) =>
        new FileSystemError({
          operation: 'save token',
          path: safeStorage.isEncryptionAvailable()
            ? getEncryptedPath()
            : getPlainPath(),
          cause
        })
    }),

  clear: Effect.try({
    try: () => {
      const encryptedPath = getEncryptedPath()
      const plainPath = getPlainPath()

      if (fs.existsSync(encryptedPath)) {
        fs.unlinkSync(encryptedPath)
      }

      if (fs.existsSync(plainPath)) {
        fs.unlinkSync(plainPath)
      }
    },
    catch: (cause) =>
      new FileSystemError({
        operation: 'clear token',
        path: getEncryptedPath(),
        cause
      })
  })
})
