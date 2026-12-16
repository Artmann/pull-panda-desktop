import { describe, expect, it } from 'vitest'

import { MissingTokenError, UnauthenticatedError } from '../../sync/errors'
import {
  errorToHttp,
  isTokenRejected,
  OctokitError,
  ValidationError
} from './errors'

describe('isTokenRejected', () => {
  it.each([
    [new UnauthenticatedError({ message: 'Bad credentials' }), true],
    [
      new OctokitError({
        message: 'Bad credentials',
        operation: 'pulls.merge',
        status: 401
      }),
      true
    ],
    [
      new OctokitError({
        message: 'Not Found',
        operation: 'pulls.merge',
        status: 404
      }),
      false
    ],
    [new MissingTokenError({ message: 'No token' }), false],
    [new ValidationError({ message: 'must be a string' }), false]
  ])('classifies %o as %s', (error, expected) => {
    expect(isTokenRejected(error)).toEqual(expected)
  })
})

describe('errorToHttp', () => {
  it('responds 401 when GitHub rejects the token', () => {
    expect(
      errorToHttp(new UnauthenticatedError({ message: 'Bad credentials' }))
    ).toEqual({ body: { error: { message: 'Bad credentials' } }, status: 401 })
  })
})
