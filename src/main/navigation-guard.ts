import type { WebContents } from 'electron'

import { openExternalUrl } from './external-url'

// The window only ever shows the app itself: the Vite dev server in
// development and the bundled index.html in packaged builds. Anything else
// (a link without a handler, a redirect from injected content) is kept out
// of the privileged window.
export function isAppUrl(url: string, appUrl: string): boolean {
  let target: URL
  let app: URL

  try {
    target = new URL(url)
    app = new URL(appUrl)
  } catch {
    return false
  }

  if (app.protocol === 'file:') {
    return target.protocol === 'file:' && target.pathname === app.pathname
  }

  return target.origin === app.origin
}

export function installNavigationGuards(
  webContents: WebContents,
  appUrl: string
): void {
  webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url, appUrl)) {
      return
    }

    event.preventDefault()
    openExternalUrl(url).catch((error: unknown) => {
      console.error('Failed to open an external URL:', error)
    })
  })

  webContents.setWindowOpenHandler(({ url }) => {
    openExternalUrl(url).catch((error: unknown) => {
      console.error('Failed to open an external URL:', error)
    })

    return { action: 'deny' }
  })
}
