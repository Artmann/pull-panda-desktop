import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Readable } from 'node:stream'

// Far above anything the renderer sends (comment and review bodies), low
// enough that a runaway client can't exhaust memory.
const maxRequestBodyBytes = 10 * 1024 * 1024

class RequestBodyTooLargeError extends Error {
  constructor() {
    super('Request body is too large')
    this.name = 'RequestBodyTooLargeError'
  }
}

class RequestAbortedError extends Error {
  constructor() {
    super('Request was aborted before its body was read')
    this.name = 'RequestAbortedError'
  }
}

// Collects the request body. Rejects when the client goes away mid-body or
// sends more than `limit` bytes, so the caller never waits forever.
export function readRequestBody(
  stream: Readable,
  limit: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []

    let isSettled = false
    let size = 0

    const settle = (error: Error | null) => {
      if (isSettled) {
        return
      }

      isSettled = true

      if (error) {
        reject(error)
      } else {
        resolve(Buffer.concat(chunks))
      }
    }

    stream.on('data', (chunk: Buffer) => {
      size += chunk.length

      if (size > limit) {
        // Keep draining so the client can still read the 413 response.
        chunks.length = 0
        settle(new RequestBodyTooLargeError())

        return
      }

      chunks.push(chunk)
    })
    stream.on('end', () => settle(null))
    stream.on('error', (error) => settle(error))
    stream.on('aborted', () => settle(new RequestAbortedError()))
    stream.on('close', () => settle(new RequestAbortedError()))
  })
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): void {
  response.writeHead(status, { 'Content-Type': 'application/json', ...headers })
  response.end(JSON.stringify(body))
}

function declaredLength(request: IncomingMessage): number | null {
  const header = request.headers['content-length']

  if (!header) {
    return null
  }

  const length = Number(header)

  return Number.isFinite(length) ? length : null
}

function toFetchRequest(
  request: IncomingMessage,
  body: Buffer | null
): Request {
  const headers = new Headers()

  for (const [key, value] of Object.entries(request.headers)) {
    if (value) {
      headers.set(key, Array.isArray(value) ? value.join(', ') : value)
    }
  }

  return new Request(`http://localhost${request.url}`, {
    body: body ? body.toString() : undefined,
    headers,
    method: request.method
  })
}

async function writeFetchResponse(
  response: ServerResponse,
  fetchResponse: Response
): Promise<void> {
  const responseBody = await fetchResponse.arrayBuffer()

  response.statusCode = fetchResponse.status

  fetchResponse.headers.forEach((value, key) => {
    response.setHeader(key, value)
  })

  response.end(Buffer.from(responseBody))
}

interface NodeRequestHandlerOptions {
  fetch: (request: Request) => Response | Promise<Response>
  // Checked before anything else so a DNS-rebound page (whose Host is its own
  // domain) never reaches the routes.
  isAllowedHost: (host: string | undefined) => boolean
  maxBodyBytes?: number
}

// Bridges Node's http server to a fetch-style handler (Hono). Every failure
// ends in a response, so a bad request never leaves a rejected promise or a
// hanging connection behind.
export function createNodeRequestHandler({
  fetch,
  isAllowedHost,
  maxBodyBytes = maxRequestBodyBytes
}: NodeRequestHandlerOptions): (
  request: IncomingMessage,
  response: ServerResponse
) => void {
  const tooLarge = () => ({ error: { message: 'Request body is too large' } })

  async function handle(
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> {
    if (!isAllowedHost(request.headers.host)) {
      response.statusCode = 421
      response.end('Misdirected request')

      return
    }

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD'

    if (hasBody && (declaredLength(request) ?? 0) > maxBodyBytes) {
      sendJson(response, 413, tooLarge(), { Connection: 'close' })

      return
    }

    const body = hasBody ? await readRequestBody(request, maxBodyBytes) : null
    const fetchResponse = await fetch(toFetchRequest(request, body))

    await writeFetchResponse(response, fetchResponse)
  }

  return (request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (error instanceof RequestAbortedError) {
        // Nobody is left to read a response.
        response.destroy()

        return
      }

      if (response.headersSent) {
        console.error('API request failed after the response started:', error)
        response.destroy()

        return
      }

      if (error instanceof RequestBodyTooLargeError) {
        sendJson(response, 413, tooLarge(), { Connection: 'close' })

        return
      }

      console.error('API request failed:', error)
      sendJson(response, 500, { error: { message: 'Internal server error' } })
    })
  }
}
