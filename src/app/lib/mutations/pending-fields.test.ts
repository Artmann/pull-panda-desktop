import { describe, expect, it } from 'vitest'

import {
  keepPendingFields,
  pendingFieldsOf,
  registerPendingFields
} from './pending-fields'

describe('pending fields', () => {
  it('keeps the local value of pending fields only', () => {
    const release = registerPendingFields([
      { entity: 'pullRequest:pr-1', field: 'state' }
    ])

    expect(
      keepPendingFields(
        'pullRequest:pr-1',
        { state: 'OPEN', title: 'From GitHub' },
        { state: 'CLOSED', title: 'Local' }
      )
    ).toEqual({ state: 'CLOSED', title: 'From GitHub' })

    release()

    expect(
      keepPendingFields(
        'pullRequest:pr-1',
        { state: 'OPEN', title: 'From GitHub' },
        { state: 'CLOSED', title: 'Local' }
      )
    ).toEqual({ state: 'OPEN', title: 'From GitHub' })
  })

  it('keeps a field pending until every mutation of it settles', () => {
    const field = { entity: 'pullRequest:pr-2', field: 'title' }
    const releaseFirst = registerPendingFields([field])
    const releaseSecond = registerPendingFields([field])

    releaseFirst()
    releaseFirst()

    expect(pendingFieldsOf('pullRequest:pr-2')).toEqual(['title'])

    releaseSecond()

    expect(pendingFieldsOf('pullRequest:pr-2')).toEqual([])
  })

  it('passes the incoming record through when there is no local copy', () => {
    const release = registerPendingFields([
      { entity: 'pullRequest:pr-3', field: 'state' }
    ])
    const incoming = { state: 'OPEN' }

    expect(keepPendingFields('pullRequest:pr-3', incoming, undefined)).toEqual(
      incoming
    )

    release()
  })
})
