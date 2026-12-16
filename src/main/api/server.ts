import fs from 'node:fs'
import http, { IncomingMessage, Server, ServerResponse } from 'node:http'
import path from 'node:path'
import { AddressInfo } from 'node:net'

import { app as electronApp } from 'electron'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

import {
  childContext,
  parentSpanIdHeader,
  startSpan,
  traceIdHeader
} from '../../telemetry/span'
import { type AppEnv } from './effect-handler'
import { getApiMainWindow, setApiMainWindow } from './main-window-ref'
import {
  createApiSecret,
  hasValidBearerToken,
  isAllowedHost
} from './request-guard'
import { checksRoute } from './routes/checks'
import { commentsRoute } from './routes/comments'
import { navigateRoute } from './routes/navigate'
import { pullRequestsRoute } from './routes/pull-requests'
import { repoCheckoutRoute } from './routes/repo-checkout'
import { reposRoute } from './routes/repos'
import { reviewsRoute } from './routes/reviews'
import { reviewThreadsRoute } from './routes/review-threads'
import { screenshotRoute } from './routes/screenshot'
import { syncsRoute } from './routes/syncs'

let server: Server | null = null
let apiPort: number | null = null
let apiSecret: string | null = null

export { getApiMainWindow, setApiMainWindow }

export interface ApiConnection {
  baseUrl: string
  secret: string
}

export function getApiConnection(): ApiConnection | null {
  if (apiPort === null || apiSecret === null) {
    return null
  }

  return { baseUrl: `http://127.0.0.1:${apiPort}`, secret: apiSecret }
}

interface StartApiServerOptions {
  // The origin the renderer's requests come from. CORS only allows this one.
  allowedOrigin: string
  getToken: () => string | null
}

interface StartedApiServer {
  port: number
  secret: string
}

function userDataFilePath(name: string): string {
  return path.join(electronApp.getPath('userData'), name)
}

export function startApiServer({
  allowedOrigin,
  getToken
}: StartApiServerOptions): Promise<StartedApiServer> {
  const secret = createApiSecret()

  let listeningPort = -1

  return new Promise((resolve, reject) => {
    const app = new Hono<AppEnv>()

    app.use(
      '*',
      cors({
        origin: allowedOrigin,
        allowMethods: ['DELETE', 'GET', 'OPTIONS', 'PATCH', 'POST', 'PUT'],
        // The renderer is cross-origin to the local API server, so the auth
        // and trace context headers added by the API client must be allowed
        // or the CORS preflight blocks every request.
        allowHeaders: [
          'Authorization',
          'Content-Type',
          traceIdHeader,
          parentSpanIdHeader
        ]
      })
    )

    // Only the renderer (and dev tooling, which reads the secret from
    // userData) knows the per-launch secret.
    app.use('*', async (context, next) => {
      if (!hasValidBearerToken(context.req.header('authorization'), secret)) {
        return context.json({ error: 'Unauthorized' }, 401)
      }

      await next()
    })

    app.use('*', async (context, next) => {
      const token = getToken()

      if (!token) {
        return context.json({ error: 'Not authenticated' }, 401)
      }

      context.set('token', token)
      await next()
    })

    // Open a span per request, parented to the renderer span when the trace
    // context headers are present, and expose its child context so the route's
    // Effect work nests under it (see `effectHandler`).
    app.use('*', async (context, next) => {
      const traceId = context.req.header(traceIdHeader)
      const parentSpanId = context.req.header(parentSpanIdHeader)
      const span = startSpan(`http ${context.req.method} ${context.req.path}`, {
        kind: 'server',
        attributes: {
          'http.method': context.req.method,
          'http.path': context.req.path
        },
        parent: traceId && parentSpanId ? { traceId, parentSpanId } : null
      })

      context.set('traceContext', childContext(span))

      try {
        await next()

        span.setAttribute('http.status', context.res.status)

        if (context.res.status >= 500) {
          span.setStatus('error', `HTTP ${context.res.status}`)
        }
      } catch (error) {
        span.setStatus(
          'error',
          error instanceof Error ? error.message : String(error)
        )

        throw error
      } finally {
        span.end()
      }
    })

    app.route('/api/checks', checksRoute)
    app.route('/api/comments', commentsRoute)
    app.route('/api/pull-requests', pullRequestsRoute)
    app.route('/api/repo-checkout', repoCheckoutRoute)
    app.route('/api/repos', reposRoute)
    app.route('/api/reviews', reviewsRoute)
    app.route('/api/review-threads', reviewThreadsRoute)
    app.route('/api/syncs', syncsRoute)

    // Tooling routes for driving the app during development. They write
    // files and steer the window, so packaged builds never expose them.
    if (!electronApp.isPackaged) {
      app.route('/api/navigate', navigateRoute)
      app.route('/api/screenshot', screenshotRoute)
    }

    app.get('/api/health', (context) => {
      return context.json({ status: 'ok' })
    })

    // Routes use the Effect-aware handler in `./effect-handler.ts` to map
    // tagged errors to HTTP responses. Anything reaching `onError` is either
    // a Hono middleware fault or a thrown exception — treat it as 500.
    app.onError((error, context) => {
      const message = error instanceof Error ? error.message : 'Unknown error'

      console.error('API Error:', error)

      return context.json({ error: { message } }, 500 as ContentfulStatusCode)
    })

    try {
      server = http.createServer(
        async (request: IncomingMessage, response: ServerResponse) => {
          // Checked before anything else so a DNS-rebound page (whose Host is
          // its own domain) never reaches the routes.
          if (!isAllowedHost(request.headers.host, listeningPort)) {
            response.statusCode = 421
            response.end('Misdirected request')

            return
          }

          const url = `http://localhost${request.url}`
          const headers = new Headers()

          for (const [key, value] of Object.entries(request.headers)) {
            if (value) {
              headers.set(key, Array.isArray(value) ? value.join(', ') : value)
            }
          }

          let body: BodyInit | undefined

          if (request.method !== 'GET' && request.method !== 'HEAD') {
            const buffer = await new Promise<Buffer>((resolve) => {
              const chunks: Buffer[] = []
              request.on('data', (chunk) => chunks.push(chunk))
              request.on('end', () => resolve(Buffer.concat(chunks)))
            })

            body = buffer.toString()
          }

          const fetchRequest = new Request(url, {
            method: request.method,
            headers,
            body
          })

          const fetchResponse = await app.fetch(fetchRequest)

          response.statusCode = fetchResponse.status

          fetchResponse.headers.forEach((value, key) => {
            response.setHeader(key, value)
          })

          const responseBody = await fetchResponse.arrayBuffer()
          response.end(Buffer.from(responseBody))
        }
      )

      server.listen(0, '127.0.0.1', () => {
        if (!server) {
          return reject(new Error('Server was unexpectedly null'))
        }

        const address = server.address() as AddressInfo

        listeningPort = address.port
        apiPort = address.port
        apiSecret = secret

        fs.writeFileSync(userDataFilePath('api-port'), String(apiPort))

        // Dev tooling (scripts, agents) reads these to call the API. Packaged
        // builds never write the secret to disk.
        if (!electronApp.isPackaged) {
          fs.writeFileSync(userDataFilePath('api-secret'), secret, {
            mode: 0o600
          })
        }

        console.log(`API server started on port ${apiPort}`)
        resolve({ port: apiPort, secret })
      })

      server.on('error', reject)
    } catch (error) {
      reject(error)
    }
  })
}

function removeUserDataFile(name: string): void {
  try {
    fs.unlinkSync(userDataFilePath(name))
  } catch {
    // The file may not exist.
  }
}

export function stopApiServer(): void {
  removeUserDataFile('api-port')
  removeUserDataFile('api-secret')

  if (server) {
    server.close()
    server = null
    apiPort = null
    apiSecret = null
    console.log('API server stopped')
  }
}
