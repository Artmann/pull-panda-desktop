import fs from 'node:fs'
import path from 'node:path'
import { simpleGit, SimpleGit } from 'simple-git'

export type CheckoutErrorCode =
  | 'dirty'
  | 'fetch-failed'
  | 'not-a-repo'
  | 'unknown'

export interface CheckoutResult {
  branch?: string
  code?: CheckoutErrorCode
  message?: string
  ok: boolean
  path?: string
}

export interface VerifyResult {
  ok: boolean
  reason?: string
}

export interface CloneResult {
  message?: string
  ok: boolean
  path?: string
}

// Passes the token to git as an HTTP header through environment variables, so
// it never appears on the command line (visible to other processes) or in the
// remote URL that git writes to `.git/config`.
export function githubAuthEnvironment(token: string): Record<string, string> {
  const credentials = Buffer.from(`x-access-token:${token}`).toString('base64')

  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${credentials}`
  }
}

// Explains why a folder can't be used as a local clone, or returns null when it
// can. Network paths are refused because merely touching them makes Windows
// authenticate to the remote host, and relative paths would resolve against
// whatever the app's working directory happens to be.
export function localPathProblem(localPath: string): string | null {
  if (localPath.startsWith('\\\\') || localPath.startsWith('//')) {
    return 'Network folders are not supported.'
  }

  if (!path.isAbsolute(localPath)) {
    return 'Folder path must be absolute.'
  }

  return null
}

// Opens a repository with fsmonitor disabled, so a hook configured in a
// cloned repository's `.git/config` can't run a program when we read it.
function openRepository(baseDir: string): SimpleGit {
  return simpleGit({ baseDir, config: ['core.fsmonitor=false'] })
}

function isGitRepo(localPath: string): boolean {
  return fs.existsSync(path.join(localPath, '.git'))
}

function originMatches(originUrl: string, fullName: string): boolean {
  const trimmed = originUrl.trim().toLowerCase()
  const target = fullName.toLowerCase()

  const patterns = [
    `git@github.com:${target}.git`,
    `git@github.com:${target}`,
    `https://github.com/${target}.git`,
    `https://github.com/${target}`,
    `ssh://git@github.com/${target}.git`,
    `ssh://git@github.com/${target}`
  ]

  return patterns.some((pattern) => trimmed === pattern)
}

export async function verifyRepo(
  localPath: string,
  fullName: string
): Promise<VerifyResult> {
  const problem = localPathProblem(localPath)

  if (problem) {
    return { ok: false, reason: problem }
  }

  if (!fs.existsSync(localPath)) {
    return { ok: false, reason: 'Folder does not exist.' }
  }

  if (!isGitRepo(localPath)) {
    return { ok: false, reason: 'Folder is not a git repository.' }
  }

  const git = openRepository(localPath)

  try {
    const originUrl = await git.remote(['get-url', 'origin'])

    if (typeof originUrl !== 'string' || originUrl.length === 0) {
      return { ok: false, reason: 'Repository has no origin remote.' }
    }

    if (!originMatches(originUrl, fullName)) {
      return {
        ok: false,
        reason: `Origin remote points at "${originUrl.trim()}", not "${fullName}".`
      }
    }

    return { ok: true }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'

    return { ok: false, reason: `Failed to read git remote: ${message}` }
  }
}

interface CloneOptions {
  fullName: string
  parentDir: string
  token?: string | null
}

export async function cloneRepo({
  fullName,
  parentDir,
  token
}: CloneOptions): Promise<CloneResult> {
  const problem = localPathProblem(parentDir)

  if (problem) {
    return { ok: false, message: problem }
  }

  if (!fs.existsSync(parentDir)) {
    return { ok: false, message: `Parent folder does not exist: ${parentDir}.` }
  }

  const repoName = fullName.split('/')[1]

  if (!repoName) {
    return { ok: false, message: `Invalid repository name: ${fullName}.` }
  }

  const targetPath = path.join(parentDir, repoName)

  if (fs.existsSync(targetPath)) {
    const verification = await verifyRepo(targetPath, fullName)

    if (verification.ok) {
      return { ok: true, path: targetPath }
    }

    return {
      ok: false,
      message: `Folder "${targetPath}" already exists and is not a clone of ${fullName}.`
    }
  }

  const cloneUrl = `https://github.com/${fullName}.git`
  const git = openRepository(parentDir)

  if (token) {
    git.env({ ...process.env, ...githubAuthEnvironment(token) })
  }

  try {
    await git.clone(cloneUrl, targetPath)

    return { ok: true, path: targetPath }
  } catch (error) {
    const raw = error instanceof Error ? error.message : 'Unknown error'

    // Strip the token from any error messages so it isn't surfaced to the UI.
    const message = token ? raw.replaceAll(token, '***') : raw

    return { ok: false, message: `Failed to clone: ${message}` }
  }
}

interface CheckoutOptions {
  headRefName: string | null
  localPath: string
  pullNumber: number
}

async function isWorkingTreeDirty(git: SimpleGit): Promise<boolean> {
  const status = await git.status()

  return !status.isClean()
}

export async function checkoutPullRequestBranch({
  headRefName,
  localPath,
  pullNumber
}: CheckoutOptions): Promise<CheckoutResult> {
  const problem = localPathProblem(localPath)

  if (problem) {
    return { code: 'not-a-repo', message: problem, ok: false }
  }

  if (!isGitRepo(localPath)) {
    return {
      code: 'not-a-repo',
      message: `"${localPath}" is no longer a git repository.`,
      ok: false
    }
  }

  const git = openRepository(localPath)
  const localBranch = headRefName ?? `pr-${pullNumber}`
  const remoteRef = `pull/${pullNumber}/head`

  try {
    if (await isWorkingTreeDirty(git)) {
      return {
        code: 'dirty',
        message:
          'Working tree has uncommitted changes. Commit or stash them before checking out a different branch.',
        ok: false
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'

    return { code: 'unknown', message, ok: false }
  }

  try {
    await git.fetch('origin', remoteRef)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'

    return {
      code: 'fetch-failed',
      message: `Failed to fetch ${remoteRef} from origin: ${message}`,
      ok: false
    }
  }

  try {
    await git.checkout(['-B', localBranch, 'FETCH_HEAD'])

    return { branch: localBranch, ok: true, path: localPath }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'

    return {
      code: 'unknown',
      message: `Failed to check out ${localBranch}: ${message}`,
      ok: false
    }
  }
}
