import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  onSessionExpired,
  reportSessionExpired,
  resetSessionExpired
} from './session-expiry'

describe('reportSessionExpired', () => {
  const listener = vi.fn()

  beforeEach(() => {
    listener.mockReset()
    resetSessionExpired()
    onSessionExpired(listener)
  })

  it('notifies the listener once however many requests fail', () => {
    reportSessionExpired()
    reportSessionExpired()
    reportSessionExpired()

    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('notifies again after the user signs back in', () => {
    reportSessionExpired()
    resetSessionExpired()
    reportSessionExpired()

    expect(listener).toHaveBeenCalledTimes(2)
  })
})
