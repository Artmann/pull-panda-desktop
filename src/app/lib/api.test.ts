/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { tracedFetch } from '@/app/lib/telemetry/traced-fetch'

import { createComment } from './api'

vi.mock('@/app/lib/telemetry/traced-fetch', () => ({
  tracedFetch: vi.fn()
}))

const request = {
  body: 'Looks good',
  owner: 'octo',
  pullNumber: 1,
  repo: 'repo'
}

describe('API error responses', () => {
  beforeEach(() => {
    window.electron = {
      ...window.electron,
      getApiConnection: vi.fn(() =>
        Promise.resolve({ baseUrl: 'http://localhost', secret: 'secret' })
      )
    }
  })

  it('uses the message the server sent', async () => {
    vi.mocked(tracedFetch).mockResolvedValue(
      new Response(JSON.stringify({ error: 'Comment body is too long' }), {
        status: 422
      })
    )

    await expect(createComment(request)).rejects.toEqual(
      new Error('Comment body is too long')
    )
  })

  it('falls back to a descriptive message when the error body is not JSON', async () => {
    vi.mocked(tracedFetch).mockResolvedValue(
      new Response('<html>Bad gateway</html>', { status: 502 })
    )

    await expect(createComment(request)).rejects.toEqual(
      new Error('Failed to create comment')
    )
  })
})
