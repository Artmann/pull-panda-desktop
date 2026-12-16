import { describe, expect, it } from 'vitest'

import {
  createApiSecret,
  hasValidBearerToken,
  isAllowedHost,
  rendererOrigin
} from './request-guard'

describe('createApiSecret', () => {
  it('creates a different long secret each time', () => {
    const first = createApiSecret()
    const second = createApiSecret()

    expect({
      different: first !== second,
      long: first.length >= 40
    }).toEqual({ different: true, long: true })
  })
})

describe('hasValidBearerToken', () => {
  it.each([
    [undefined, false],
    ['', false],
    ['secret', false],
    ['Basic secret', false],
    ['Bearer secre', false],
    ['Bearer secret2', false],
    ['Bearer secret', true]
  ])('%j is %j', (authorization, expected) => {
    expect(hasValidBearerToken(authorization, 'secret')).toEqual(expected)
  })
})

describe('isAllowedHost', () => {
  it.each([
    ['127.0.0.1:4000', true],
    ['localhost:4000', true],
    ['127.0.0.1:4001', false],
    ['localhost', false],
    ['evil.test:4000', false],
    [undefined, false]
  ])('%j is %j', (host, expected) => {
    expect(isAllowedHost(host, 4000)).toEqual(expected)
  })
})

describe('rendererOrigin', () => {
  it('uses the dev server origin in development', () => {
    expect(rendererOrigin('http://localhost:5173/some/path')).toEqual(
      'http://localhost:5173'
    )
  })

  it('uses the null origin of file:// pages in packaged builds', () => {
    expect(rendererOrigin(undefined)).toEqual('null')
  })
})
