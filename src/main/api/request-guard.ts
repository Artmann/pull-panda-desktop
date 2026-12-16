import { randomBytes, timingSafeEqual } from 'node:crypto'

// Guards for the local HTTP API. The server only listens on the loopback
// interface, but any web page the user opens can still send requests to
// `127.0.0.1`, so every request has to prove it comes from the app's own
// renderer (the bearer secret) and target the loopback host by name (which
// blocks DNS rebinding, where a hostile domain resolves to 127.0.0.1).

export function createApiSecret(): string {
  return randomBytes(32).toString('base64url')
}

export function hasValidBearerToken(
  authorization: string | undefined,
  secret: string
): boolean {
  if (!authorization?.startsWith('Bearer ')) {
    return false
  }

  const provided = Buffer.from(authorization.slice('Bearer '.length))
  const expected = Buffer.from(secret)

  if (provided.length !== expected.length) {
    return false
  }

  return timingSafeEqual(provided, expected)
}

export function isAllowedHost(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`
}

// The renderer loads from the Vite dev server in development and from a
// file:// URL in packaged builds, whose fetches carry the origin "null".
export function rendererOrigin(devServerUrl: string | undefined): string {
  if (!devServerUrl) {
    return 'null'
  }

  return new URL(devServerUrl).origin
}
