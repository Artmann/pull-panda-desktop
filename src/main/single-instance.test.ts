import { describe, expect, it, vi } from 'vitest'

import { showAppWindow } from './single-instance'

function createWindowStub({
  isDestroyed = false,
  isMinimized = false
}: { isDestroyed?: boolean; isMinimized?: boolean } = {}) {
  const calls: string[] = []

  return {
    calls,
    window: {
      focus: () => calls.push('focus'),
      isDestroyed: () => isDestroyed,
      isMinimized: () => isMinimized,
      restore: () => calls.push('restore'),
      show: () => calls.push('show')
    }
  }
}

describe('showAppWindow', () => {
  it('restores a minimized window and focuses it', () => {
    const { calls, window } = createWindowStub({ isMinimized: true })
    const createWindow = vi.fn()

    showAppWindow({ canCreateWindow: true, createWindow, window })

    expect({ calls, created: createWindow.mock.calls.length }).toEqual({
      calls: ['restore', 'show', 'focus'],
      created: 0
    })
  })

  it('focuses a window that is not minimized without restoring it', () => {
    const { calls, window } = createWindowStub()

    showAppWindow({ canCreateWindow: true, createWindow: vi.fn(), window })

    expect(calls).toEqual(['show', 'focus'])
  })

  it('creates a window when none is open', () => {
    const createWindow = vi.fn()

    showAppWindow({ canCreateWindow: true, createWindow, window: null })

    expect(createWindow).toHaveBeenCalledTimes(1)
  })

  it('creates a window when the previous one was destroyed', () => {
    const { calls, window } = createWindowStub({ isDestroyed: true })
    const createWindow = vi.fn()

    showAppWindow({ canCreateWindow: true, createWindow, window })

    expect({ calls, created: createWindow.mock.calls.length }).toEqual({
      calls: [],
      created: 1
    })
  })

  it('does not create a window while the app is still starting', () => {
    const createWindow = vi.fn()

    showAppWindow({ canCreateWindow: false, createWindow, window: null })

    expect(createWindow).not.toHaveBeenCalled()
  })
})
