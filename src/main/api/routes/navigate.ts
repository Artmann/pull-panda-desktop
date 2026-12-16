import { Hono } from 'hono'

import { ipcChannels } from '../../../lib/ipc/channels'
import { getApiMainWindow } from '../main-window-ref'
import type { AppEnv } from '../effect-handler'

// Dev-only route (see `server.ts`) that lets tooling move the app to a route.

export const navigateRoute = new Hono<AppEnv>()

navigateRoute.post('/', async (context) => {
  const mainWindow = getApiMainWindow()

  if (!mainWindow) {
    return context.json({ error: 'Main window not available' }, 503)
  }

  let body: unknown

  try {
    body = await context.req.json()
  } catch {
    return context.json({ error: 'Invalid JSON body' }, 400)
  }

  const path =
    typeof body === 'object' && body !== null && 'path' in body
      ? body.path
      : undefined

  if (typeof path !== 'string' || !path.startsWith('/')) {
    return context.json(
      { error: 'path must be a string starting with "/"' },
      400
    )
  }

  mainWindow.webContents.send(ipcChannels.NavigateTo, path)
  mainWindow.show()
  mainWindow.focus()

  return context.json({ success: true, path })
})
