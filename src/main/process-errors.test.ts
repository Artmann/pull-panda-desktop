import { EventEmitter } from 'node:events'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  installProcessErrorHandlers,
  runStartup,
  startupErrorMessage
} from './process-errors'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('runStartup', () => {
  it('reports a failing startup instead of rejecting', async () => {
    const onFailure = vi.fn()

    await runStartup({
      onFailure,
      start: () => Promise.reject(new Error('migration failed'))
    })

    expect(onFailure.mock.calls).toEqual([
      [startupErrorMessage(new Error('migration failed'))]
    ])
  })

  it('does not report a successful startup', async () => {
    const onFailure = vi.fn()

    await runStartup({ onFailure, start: () => Promise.resolve() })

    expect(onFailure).not.toHaveBeenCalled()
  })
})

describe('startupErrorMessage', () => {
  it('includes the error message', () => {
    expect(startupErrorMessage(new Error('migration failed'))).toEqual(
      [
        'Pull Panda could not start and will now quit.',
        '',
        'migration failed',
        '',
        'Try opening it again. If this keeps happening, please report the message above.'
      ].join('\n')
    )
  })
})

describe('installProcessErrorHandlers', () => {
  it('logs uncaught errors and rejections', () => {
    const target = new EventEmitter()
    const failure = new Error('stray')

    installProcessErrorHandlers(target)

    target.emit('unhandledRejection', failure)
    target.emit('uncaughtException', failure)

    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['Unhandled error (unhandledRejection):', failure],
      ['Unhandled error (uncaughtException):', failure]
    ])
  })
})
