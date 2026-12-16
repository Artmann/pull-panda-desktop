import { describe, expect, it } from 'vitest'

import { isAppUrl } from './navigation-guard'

describe('isAppUrl', () => {
  describe('in development', () => {
    const appUrl = 'http://localhost:5173'

    it.each([
      ['http://localhost:5173/', true],
      ['http://localhost:5173/#/pull-requests/1', true],
      ['http://localhost:5174/', false],
      ['http://127.0.0.1:5173/', false],
      ['https://github.com/', false],
      ['file:///C:/app/index.html', false]
    ])('%j is %j', (url, expected) => {
      expect(isAppUrl(url, appUrl)).toEqual(expected)
    })
  })

  describe('in packaged builds', () => {
    const appUrl = 'file:///C:/app/resources/renderer/main_window/index.html'

    it.each([
      ['file:///C:/app/resources/renderer/main_window/index.html', true],
      [
        'file:///C:/app/resources/renderer/main_window/index.html#/settings',
        true
      ],
      ['file:///C:/Windows/System32/calc.exe', false],
      ['file:///C:/app/resources/renderer/main_window/other.html', false],
      ['https://evil.test/index.html', false],
      ['not a url', false]
    ])('%j is %j', (url, expected) => {
      expect(isAppUrl(url, appUrl)).toEqual(expected)
    })
  })
})
