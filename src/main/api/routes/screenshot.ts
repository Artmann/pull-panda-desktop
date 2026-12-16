import fs from 'node:fs'
import path from 'node:path'

import { app } from 'electron'
import { Hono } from 'hono'

import { getApiMainWindow } from '../main-window-ref'
import type { AppEnv } from '../effect-handler'

// Dev-only route (see `server.ts`) that lets tooling capture the window.

export const screenshotRoute = new Hono<AppEnv>()

// The app path is the repository root when running unpackaged, so screenshots
// land in `<repo>/screenshots` no matter which directory started the app.
function screenshotsDirectory(): string {
  return path.join(app.getAppPath(), 'screenshots')
}

// Keeps only the last path segment and a conservative character set, so a
// requested name can never point outside the screenshots directory, and always
// ends in `.png`.
export function sanitizeScreenshotFilename(
  requested: unknown,
  fallback: string
): string {
  if (typeof requested !== 'string') {
    return fallback
  }

  const lastSegment = requested.split(/[\\/]/).pop() ?? ''
  const name = lastSegment
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/^\.+/, '')
    .replace(/\.png$/i, '')

  if (name.length === 0) {
    return fallback
  }

  return `${name}.png`
}

async function requestedFilename(
  readJson: () => Promise<unknown>
): Promise<unknown> {
  try {
    const body = await readJson()

    if (typeof body === 'object' && body !== null && 'filename' in body) {
      return body.filename
    }
  } catch {
    // No body or invalid JSON is fine, use the default filename.
  }

  return
}

screenshotRoute.post('/', async (context) => {
  const mainWindow = getApiMainWindow()

  if (!mainWindow) {
    return context.json({ error: 'Main window not available' }, 503)
  }

  const filename = sanitizeScreenshotFilename(
    await requestedFilename(() => context.req.json()),
    `screenshot-${Date.now()}.png`
  )

  const image = await mainWindow.webContents.capturePage()
  const buffer = image.toPNG()

  const directory = screenshotsDirectory()

  if (!fs.existsSync(directory)) {
    fs.mkdirSync(directory, { recursive: true })
  }

  const filePath = path.join(directory, filename)

  fs.writeFileSync(filePath, buffer)

  return context.json({ success: true, path: filePath, filename })
})
