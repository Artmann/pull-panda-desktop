import type { ReactElement } from 'react'
import { createRoot } from 'react-dom/client'

import { Button } from '@/app/components/ui/button'

function StartupError({ message }: { message: string }): ReactElement {
  return (
    <div className="h-screen flex flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-lg font-semibold">Pull Panda could not start</h1>

      <p className="max-w-md text-sm text-muted-foreground">{message}</p>

      <Button
        onClick={() => {
          window.location.reload()
        }}
        variant="outline"
      >
        Reload
      </Button>
    </div>
  )
}

/**
 * Replaces the blank window with an explanation and a way to try again when
 * the renderer fails before the app has mounted, for example because the
 * bootstrap data could not be read.
 */
export function renderStartupError(error: unknown): void {
  console.error('Failed to start the renderer:', error)

  const message =
    error instanceof Error && error.message
      ? error.message
      : 'Something went wrong while loading your data.'

  const container = document.getElementById('root') ?? document.body

  createRoot(container).render(<StartupError message={message} />)
}
