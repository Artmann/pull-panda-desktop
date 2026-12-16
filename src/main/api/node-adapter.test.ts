import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { PassThrough } from 'node:stream'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createNodeRequestHandler, readRequestBody } from './node-adapter'

let server: http.Server | null = null

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  vi.restoreAllMocks()

  const running = server

  server = null

  if (running) {
    running.closeAllConnections()
    await new Promise((resolve) => running.close(resolve))
  }
})

async function startServer(
  fetch: (request: Request) => Response | Promise<Response>,
  maxBodyBytes = 16
): Promise<number> {
  const started = http.createServer(
    createNodeRequestHandler({
      fetch,
      isAllowedHost: () => true,
      maxBodyBytes
    })
  )

  server = started

  await new Promise<void>((resolve) => {
    started.listen(0, '127.0.0.1', resolve)
  })

  return (started.address() as AddressInfo).port
}

function post(
  port: number,
  body: string
): Promise<{ body: string; status: number }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        headers: { 'Content-Length': Buffer.byteLength(body) },
        host: '127.0.0.1',
        method: 'POST',
        path: '/api/comments',
        port
      },
      (response) => {
        const chunks: Buffer[] = []

        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => {
          resolve({
            body: Buffer.concat(chunks).toString(),
            status: response.statusCode ?? 0
          })
        })
      }
    )

    request.on('error', reject)
    request.end(body)
  })
}

describe('createNodeRequestHandler', () => {
  it('passes the request body to the fetch handler', async () => {
    const port = await startServer(
      async (request) => new Response(`got ${await request.text()}`)
    )

    expect(await post(port, 'hello')).toEqual({
      body: 'got hello',
      status: 200
    })
  })

  it('answers a request whose body is over the limit with 413', async () => {
    const fetch = vi.fn(() => new Response('ok'))
    const port = await startServer(fetch)

    const response = await post(port, 'x'.repeat(17))

    expect({ calls: fetch.mock.calls.length, response }).toEqual({
      calls: 0,
      response: {
        body: JSON.stringify({
          error: { message: 'Request body is too large' }
        }),
        status: 413
      }
    })
  })

  it('answers with 500 when the fetch handler throws', async () => {
    const port = await startServer(() => {
      throw new Error('boom')
    })

    expect(await post(port, 'hello')).toEqual({
      body: JSON.stringify({ error: { message: 'Internal server error' } }),
      status: 500
    })
  })

  it('stops waiting for a body when the client goes away', async () => {
    const fetch = vi.fn(() => new Response('ok'))
    const port = await startServer(fetch)
    const unhandled = vi.fn()

    process.on('unhandledRejection', unhandled)

    try {
      await new Promise<void>((resolve) => {
        const request = http.request({
          headers: { 'Content-Length': 10 },
          host: '127.0.0.1',
          method: 'POST',
          path: '/api/comments',
          port
        })

        request.on('error', () => resolve())
        request.write('abc', () => {
          request.destroy()
        })
      })

      await new Promise((resolve) => setTimeout(resolve, 50))
    } finally {
      process.off('unhandledRejection', unhandled)
    }

    expect({
      calls: fetch.mock.calls.length,
      unhandled: unhandled.mock.calls.length
    }).toEqual({ calls: 0, unhandled: 0 })
  })
})

describe('readRequestBody', () => {
  it('resolves with the whole body', async () => {
    const stream = new PassThrough()
    const body = readRequestBody(stream, 16)

    stream.end('hello')

    expect((await body).toString()).toEqual('hello')
  })

  it('rejects a streamed body that grows over the limit', async () => {
    const stream = new PassThrough()
    const body = readRequestBody(stream, 4)

    stream.write('abc')
    stream.write('def')

    await expect(body).rejects.toThrow('Request body is too large')
  })

  it('rejects when the request is aborted', async () => {
    const stream = new PassThrough()
    const body = readRequestBody(stream, 16)

    stream.write('abc')
    stream.emit('aborted')

    await expect(body).rejects.toThrow('Request was aborted')
  })

  it('rejects when the stream fails', async () => {
    const stream = new PassThrough()
    const body = readRequestBody(stream, 16)

    stream.destroy(new Error('socket hang up'))

    await expect(body).rejects.toThrow('socket hang up')
  })

  it('rejects when the stream closes before it ends', async () => {
    const stream = new PassThrough()
    const body = readRequestBody(stream, 16)

    stream.write('abc')
    stream.destroy()

    await expect(body).rejects.toThrow('Request was aborted')
  })
})
