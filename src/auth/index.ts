import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

export type AuthStatus =
  | 'authenticated'
  | 'error'
  | 'idle'
  | 'loading'
  | 'polling'
  | 'requesting'

export interface DeviceCodeResponse {
  device_code: string
  user_code: string
  verification_uri: string
  expires_in: number
  interval: number
}

export interface GitHubUser {
  avatar_url: string
  login: string
  name: string | null
}

// Owner read and write only. This matters most for the plain-text fallback
// (Linux without a keyring), where file permissions are the only protection.
const privateFileMode = 0o600

// The token as last read from or written to disk. `undefined` means it hasn't
// been read yet. Every sync and API request asks for the token, so it is
// decrypted once and kept in memory; saving and clearing keep it current.
let cachedToken: string | null | undefined

export function getTokenPath(): string {
  return path.join(app.getPath('userData'), 'github-token.enc')
}

function getPlainTokenPath(): string {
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

function readTokenFromDisk(): string | null {
  if (safeStorage.isEncryptionAvailable()) {
    const tokenPath = getTokenPath()

    if (fs.existsSync(tokenPath)) {
      try {
        return safeStorage.decryptString(fs.readFileSync(tokenPath))
      } catch {
        return null
      }
    }
  }

  const plainPath = getPlainTokenPath()

  if (fs.existsSync(plainPath)) {
    restrictExistingFile(plainPath)

    try {
      return fs.readFileSync(plainPath, 'utf-8').trim()
    } catch {
      return null
    }
  }

  return null
}

// The one place the GitHub token is read. Synchronous because the sync
// runtime's TokenProvider and the HTTP API need a plain function.
export function loadToken(): string | null {
  if (cachedToken === undefined) {
    cachedToken = readTokenFromDisk()
  }

  return cachedToken
}

// Stores the token encrypted when the OS keyring is available, and in a
// private plain-text file otherwise. Throws when the file can't be written.
export function saveToken(token: string): void {
  cachedToken = undefined

  if (safeStorage.isEncryptionAvailable()) {
    writePrivateFile(getTokenPath(), safeStorage.encryptString(token))

    const plainPath = getPlainTokenPath()

    if (fs.existsSync(plainPath)) {
      fs.unlinkSync(plainPath)
    }
  } else {
    console.warn('safeStorage not available, storing token in plain text')
    writePrivateFile(getPlainTokenPath(), token)
  }

  cachedToken = token
}

// Deletes the stored token. Throws when a file can't be deleted; the next
// read then goes back to disk.
export function clearToken(): void {
  cachedToken = undefined

  for (const tokenPath of [getTokenPath(), getPlainTokenPath()]) {
    if (fs.existsSync(tokenPath)) {
      fs.unlinkSync(tokenPath)
    }
  }

  cachedToken = null
}
