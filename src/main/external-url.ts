import { shell } from 'electron'

// `shell.openExternal` hands the URL to the OS, which happily runs file:,
// search-ms:, ms-msdt: and other protocol handlers. Only web and mail links
// are ever opened from the app.
const safeProtocols = new Set(['http:', 'https:', 'mailto:'])

function parseUrl(url: unknown): URL | null {
  if (typeof url !== 'string') {
    return null
  }

  try {
    return new URL(url)
  } catch {
    return null
  }
}

export function isSafeExternalUrl(url: unknown): url is string {
  const parsed = parseUrl(url)

  return parsed !== null && safeProtocols.has(parsed.protocol)
}

export function isGitHubUrl(url: unknown): url is string {
  const parsed = parseUrl(url)

  return (
    parsed !== null &&
    parsed.protocol === 'https:' &&
    parsed.hostname === 'github.com'
  )
}

export async function openExternalUrl(
  url: unknown,
  isAllowed: (url: unknown) => url is string = isSafeExternalUrl
): Promise<{ success: boolean }> {
  if (!isAllowed(url)) {
    console.warn('Refused to open an external URL:', url)

    return { success: false }
  }

  await shell.openExternal(url)

  return { success: true }
}
