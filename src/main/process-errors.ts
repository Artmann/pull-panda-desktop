import { createSpanId } from '../telemetry/ids'
import { getTelemetryStore } from '../telemetry/store'

type ProcessErrorKind = 'uncaughtException' | 'unhandledRejection'

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? error.message
  }

  return String(error)
}

// Logs to the console and, in dev builds, to the local telemetry store so it
// shows up in the telemetry dashboard. Packaged builds have no store.
export function recordProcessError(
  kind: ProcessErrorKind,
  error: unknown
): void {
  console.error(`Unhandled error (${kind}):`, error)

  const timestamp = Date.now()

  getTelemetryStore()?.recordLogs([
    {
      attributes: { 'error.kind': kind },
      id: `${timestamp}-process-${createSpanId()}`,
      level: 'error',
      message: describeError(error).slice(0, 2000),
      source: 'main',
      spanId: null,
      timestamp,
      traceId: null
    }
  ])
}

interface ProcessErrorTarget {
  on: (
    event: ProcessErrorKind,
    listener: (error: unknown) => void
  ) => unknown
}

// A stray rejection from a background task (a sync, a timer) should not take
// the whole app down, so these log instead of crashing.
export function installProcessErrorHandlers(
  target: ProcessErrorTarget = process
): void {
  target.on('uncaughtException', (error) => {
    recordProcessError('uncaughtException', error)
  })
  target.on('unhandledRejection', (reason) => {
    recordProcessError('unhandledRejection', reason)
  })
}

export function startupErrorMessage(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error)

  return [
    'Pull Panda could not start and will now quit.',
    '',
    detail,
    '',
    'Try opening it again. If this keeps happening, please report the message above.'
  ].join('\n')
}

interface RunStartupOptions {
  onFailure: (message: string) => void
  start: () => Promise<void>
}

// Without this a failing migration or API server start left the app running
// with no window and no explanation.
export async function runStartup({
  onFailure,
  start
}: RunStartupOptions): Promise<void> {
  try {
    await start()
  } catch (error) {
    console.error('Startup failed:', error)
    onFailure(startupErrorMessage(error))
  }
}
