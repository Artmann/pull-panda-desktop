// IPC arguments come from the renderer, so check their types at runtime
// instead of trusting the handler's parameter annotations.

export function parsePollTokenArguments(
  deviceCode: unknown,
  interval: unknown
): { deviceCode: string; interval: number } {
  if (typeof deviceCode !== 'string' || deviceCode.length === 0) {
    throw new TypeError('deviceCode must be a non-empty string.')
  }

  if (typeof interval !== 'number' || !Number.isFinite(interval)) {
    throw new TypeError('interval must be a finite number.')
  }

  return { deviceCode, interval }
}

export function parseReportingEnabled(enabled: unknown): boolean {
  if (typeof enabled !== 'boolean') {
    throw new TypeError('enabled must be a boolean.')
  }

  return enabled
}
