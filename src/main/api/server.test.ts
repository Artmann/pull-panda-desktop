import http from 'node:http'

import { app as electronApp } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { getApiConnection, startApiServer, stopApiServer } from './server'

const fsMocks = vi.hoisted(() => ({
  unlinkSync: vi.fn(),
  writeFileSync: vi.fn()
}))

// Keep the real fs module but stub the two calls that touch the port file so
// tests never write to disk. The electron stub resolves userData to ''.
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('node:fs') & { default: typeof import('node:fs') }
  >()

  return {
    ...actual,
    default: {
      ...actual.default,
      unlinkSync: fsMocks.unlinkSync,
      writeFileSync: fsMocks.writeFileSync
    }
  }
})

afterEach(() => {
  stopApiServer()
  vi.clearAllMocks()
  Object.assign(electronApp, { isPackaged: false })
})

const allowedOrigin = 'http://localhost:5173'

// node:http instead of fetch, because fetch does not let callers set Host.
function sendRequest(
  port: number,
  options: { headers?: http.OutgoingHttpHeaders; method?: string; path: string }
): Promise<{
  body: string
  headers: http.IncomingHttpHeaders
  status: number
}> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        headers: options.headers,
        host: '127.0.0.1',
        method: options.method ?? 'GET',
        path: options.path,
        port
      },
      (response) => {
        const chunks: Buffer[] = []

        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => {
          resolve({
            body: Buffer.concat(chunks).toString(),
            headers: response.headers,
            status: response.statusCode ?? 0
          })
        })
      }
    )

    request.on('error', reject)
    request.end()
  })
}

describe('startApiServer', () => {
  it('rejects requests without a bearer token with 401', async () => {
    const { port } = await startApiServer({
      allowedOrigin,
      getToken: () => 'token_123'
    })

    const response = await fetch(`http://127.0.0.1:${port}/api/health`)

    expect({ json: await response.json(), status: response.status }).toEqual({
      json: { error: 'Unauthorized' },
      status: 401
    })
  })

  it('rejects requests with the wrong bearer token with 401', async () => {
    const { port, secret } = await startApiServer({
      allowedOrigin,
      getToken: () => 'token_123'
    })

    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { Authorization: `Bearer ${secret}x` }
    })

    expect(response.status).toEqual(401)
  })

  it('rejects text/plain posts from web pages that do not know the secret', async () => {
    const { port } = await startApiServer({
      allowedOrigin,
      getToken: () => 'token_123'
    })

    const response = await fetch(`http://127.0.0.1:${port}/api/syncs`, {
      body: JSON.stringify({ reason: 'manual' }),
      headers: { 'Content-Type': 'text/plain', Origin: 'https://evil.test' },
      method: 'POST'
    })

    expect(response.status).toEqual(401)
  })

  it('rejects requests for a foreign Host with 421', async () => {
    const { port, secret } = await startApiServer({
      allowedOrigin,
      getToken: () => 'token_123'
    })

    const response = await sendRequest(port, {
      headers: {
        Authorization: `Bearer ${secret}`,
        Host: `rebound.evil.test:${port}`
      },
      path: '/api/health'
    })

    expect({ body: response.body, status: response.status }).toEqual({
      body: 'Misdirected request',
      status: 421
    })
  })

  it('accepts localhost as the Host', async () => {
    const { port, secret } = await startApiServer({
      allowedOrigin,
      getToken: () => 'token_123'
    })

    const response = await sendRequest(port, {
      headers: { Authorization: `Bearer ${secret}`, Host: `localhost:${port}` },
      path: '/api/health'
    })

    expect({ body: response.body, status: response.status }).toEqual({
      body: JSON.stringify({ status: 'ok' }),
      status: 200
    })
  })

  it('only allows the renderer origin in CORS preflights', async () => {
    const { port } = await startApiServer({
      allowedOrigin,
      getToken: () => 'token_123'
    })

    const preflight = (origin: string) =>
      sendRequest(port, {
        headers: {
          'Access-Control-Request-Headers': 'authorization',
          'Access-Control-Request-Method': 'POST',
          Host: `127.0.0.1:${port}`,
          Origin: origin
        },
        method: 'OPTIONS',
        path: '/api/syncs'
      })

    const allowed = await preflight(allowedOrigin)
    const blocked = await preflight('https://evil.test')

    expect({
      allowed: allowed.headers['access-control-allow-origin'],
      blocked: blocked.headers['access-control-allow-origin']
    }).toEqual({ allowed: allowedOrigin, blocked: undefined })
  })

  it('rejects requests with 401 when no GitHub token is available', async () => {
    const { port, secret } = await startApiServer({
      allowedOrigin,
      getToken: () => null
    })

    const response = await fetch(`http://127.0.0.1:${port}/api/syncs`, {
      body: JSON.stringify({ reason: 'manual' }),
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json'
      },
      method: 'POST'
    })

    expect({ json: await response.json(), status: response.status }).toEqual({
      json: { error: 'Not authenticated' },
      status: 401
    })
  })

  it('serves the health endpoint with the right token and writes the port and secret files', async () => {
    const { port, secret } = await startApiServer({
      allowedOrigin,
      getToken: () => 'token_123'
    })

    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { Authorization: `Bearer ${secret}` }
    })

    expect({ json: await response.json(), status: response.status }).toEqual({
      json: { status: 'ok' },
      status: 200
    })
    expect(getApiConnection()).toEqual({
      baseUrl: `http://127.0.0.1:${port}`,
      secret
    })
    expect(fsMocks.writeFileSync.mock.calls).toEqual([
      ['api-port', String(port)],
      ['api-secret', secret, { mode: 0o600 }]
    ])
  })

  it('removes the port and secret files when the server is stopped', async () => {
    await startApiServer({ allowedOrigin, getToken: () => 'token_123' })

    stopApiServer()

    expect(fsMocks.unlinkSync.mock.calls).toEqual([
      ['api-port'],
      ['api-secret']
    ])
    expect(getApiConnection()).toEqual(null)
  })

  it('does not expose the dev tooling routes in packaged builds', async () => {
    Object.assign(electronApp, { isPackaged: true })

    const { port, secret } = await startApiServer({
      allowedOrigin,
      getToken: () => 'token_123'
    })

    const statuses = await Promise.all(
      ['/api/navigate', '/api/screenshot'].map(async (route) => {
        const response = await fetch(`http://127.0.0.1:${port}${route}`, {
          body: JSON.stringify({ path: '/' }),
          headers: {
            Authorization: `Bearer ${secret}`,
            'Content-Type': 'application/json'
          },
          method: 'POST'
        })

        return response.status
      })
    )

    expect(statuses).toEqual([404, 404])
  })
})
