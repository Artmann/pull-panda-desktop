import { describe, expect, it } from 'vitest'

import { parsePollTokenArguments, parseReportingEnabled } from './ipc-arguments'

describe('parsePollTokenArguments', () => {
  it('returns valid arguments', () => {
    expect(parsePollTokenArguments('device_123', 5)).toEqual({
      deviceCode: 'device_123',
      interval: 5
    })
  })

  it.each([
    ['a missing device code', undefined, 5],
    ['an empty device code', '', 5],
    ['a non-string device code', { code: 'device_123' }, 5],
    ['a string interval', 'device_123', '5'],
    ['a NaN interval', 'device_123', Number.NaN],
    ['an infinite interval', 'device_123', Number.POSITIVE_INFINITY]
  ])('rejects %s', (_label, deviceCode, interval) => {
    expect(() => parsePollTokenArguments(deviceCode, interval)).toThrow(
      TypeError
    )
  })
})

describe('parseReportingEnabled', () => {
  it.each([true, false])('returns %s', (enabled) => {
    expect(parseReportingEnabled(enabled)).toEqual(enabled)
  })

  it.each(['false', 0, null, undefined])('rejects %s', (enabled) => {
    expect(() => parseReportingEnabled(enabled)).toThrow(TypeError)
  })
})
