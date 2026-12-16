interface FocusableWindow {
  focus: () => void
  isDestroyed: () => boolean
  isMinimized: () => boolean
  restore: () => void
  show: () => void
}

interface ShowAppWindowOptions {
  // False while the app is still starting up. The startup code creates the
  // window itself, so creating one here would open a second window.
  canCreateWindow: boolean
  createWindow: () => void
  window: FocusableWindow | null
}

// Runs in the first instance when the user launches the app again. The second
// launch quits right away, so bring the window that is already open forward,
// or open one when it was closed (macOS keeps the app running without one).
export function showAppWindow({
  canCreateWindow,
  createWindow,
  window
}: ShowAppWindowOptions): void {
  if (!window || window.isDestroyed()) {
    if (canCreateWindow) {
      createWindow()
    }

    return
  }

  if (window.isMinimized()) {
    window.restore()
  }

  window.show()
  window.focus()
}
