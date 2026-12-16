import { shell } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { isGitHubUrl, isSafeExternalUrl, openExternalUrl } from './external-url'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('isSafeExternalUrl', () => {
  it.each([
    ['https://github.com/owner/repo/pull/1', true],
    ['http://example.com', true],
    ['mailto:someone@example.com', true],
    ['file:///C:/Windows/System32/calc.exe', false],
    ['search-ms:query=x&crumb=location:\\\\evil.test\\share', false],
    ['ms-msdt:/id PCWDiagnostic', false],
    ['javascript:alert(1)', false],
    ['\\\\evil.test\\share\\payload.exe', false],
    ['//evil.test/share', false],
    ['not a url', false],
    [42, false],
    [undefined, false]
  ])('%j is %j', (url, expected) => {
    expect(isSafeExternalUrl(url)).toEqual(expected)
  })
})

describe('isGitHubUrl', () => {
  it.each([
    ['https://github.com/login/device', true],
    ['http://github.com/login/device', false],
    ['https://github.com.evil.test/login/device', false],
    ['https://evil.test/?https://github.com/', false],
    ['mailto:someone@github.com', false]
  ])('%j is %j', (url, expected) => {
    expect(isGitHubUrl(url)).toEqual(expected)
  })
})

describe('openExternalUrl', () => {
  it('opens allowed URLs', async () => {
    const openExternal = vi.spyOn(shell, 'openExternal')

    const result = await openExternalUrl('https://github.com/')

    expect({ calls: openExternal.mock.calls, result }).toEqual({
      calls: [['https://github.com/']],
      result: { success: true }
    })
  })

  it('refuses blocked URLs and logs a warning', async () => {
    const openExternal = vi.spyOn(shell, 'openExternal')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const result = await openExternalUrl('file:///etc/passwd')

    expect({
      calls: openExternal.mock.calls,
      result,
      warnings: warn.mock.calls
    }).toEqual({
      calls: [],
      result: { success: false },
      warnings: [['Refused to open an external URL:', 'file:///etc/passwd']]
    })
  })

  it('applies a stricter check when given one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const result = await openExternalUrl('https://example.com/', isGitHubUrl)

    expect(result).toEqual({ success: false })
  })
})
