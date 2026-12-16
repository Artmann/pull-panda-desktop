import fs from 'node:fs'

// Antivirus scanners and search indexers on Windows briefly hold files open,
// which makes a rename fail with one of these codes. They clear up quickly.
const transientRenameErrorCodes = new Set(['EACCES', 'EBUSY', 'EPERM'])
const renameAttempts = 5
const renameRetryDelayMs = 50

function errorCodeOf(error: unknown): string | null {
  if (error instanceof Error && 'code' in error) {
    return typeof error.code === 'string' ? error.code : null
  }

  return null
}

// Blocks the thread. The quit-time save has to finish before the process
// exits, so the retry can't wait asynchronously.
function sleepSync(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)
}

function renameWithRetry(from: string, to: string): void {
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(from, to)

      return
    } catch (error) {
      const code = errorCodeOf(error)
      const canRetry =
        code !== null &&
        transientRenameErrorCodes.has(code) &&
        attempt < renameAttempts

      if (!canRetry) {
        throw error
      }

      sleepSync(renameRetryDelayMs * attempt)
    }
  }
}

export function temporaryPathOf(filePath: string): string {
  return `${filePath}.tmp`
}

// Writes the data next to the target, flushes it to disk and renames it over
// the target. A crash at any point leaves either the old file or the new one,
// never a truncated mix of both.
export function writeFileAtomically(filePath: string, data: Uint8Array): void {
  const temporaryPath = temporaryPathOf(filePath)
  const descriptor = fs.openSync(temporaryPath, 'w')

  try {
    fs.writeSync(descriptor, data)
    fs.fsyncSync(descriptor)
  } finally {
    fs.closeSync(descriptor)
  }

  renameWithRetry(temporaryPath, filePath)
}

interface OpenWithRecoveryOptions<T> {
  // Injected so tests get a predictable file name.
  now?: () => Date
  onRecovered?: (corruptPath: string, error: unknown) => void
  // Opens (and migrates) the database. Receives null when there is no file.
  open: (contents: Buffer | null) => T
}

function corruptPathOf(filePath: string, date: Date): string {
  const timestamp = date.toISOString().replace(/[:.]/g, '-')

  return `${filePath}.corrupt-${timestamp}`
}

function removeStaleTemporaryFile(filePath: string): void {
  try {
    fs.unlinkSync(temporaryPathOf(filePath))
  } catch {
    // There is usually no leftover file.
  }
}

function readIfExists(filePath: string): Buffer | null {
  try {
    return fs.readFileSync(filePath)
  } catch (error) {
    if (errorCodeOf(error) === 'ENOENT') {
      return null
    }

    throw error
  }
}

// The database only caches GitHub data, so a file that can't be opened is
// moved aside and the app starts with an empty one that syncs again, instead
// of failing to launch.
export function openWithRecovery<T>(
  filePath: string,
  { now = () => new Date(), onRecovered, open }: OpenWithRecoveryOptions<T>
): T {
  // A leftover temporary file is from a save that crashed before its rename.
  // The database file itself is still the last complete save.
  removeStaleTemporaryFile(filePath)

  const contents = readIfExists(filePath)

  if (!contents) {
    return open(null)
  }

  try {
    return open(contents)
  } catch (error) {
    const corruptPath = corruptPathOf(filePath, now())

    renameWithRetry(filePath, corruptPath)
    onRecovered?.(corruptPath, error)

    return open(null)
  }
}
