/**
 * @vitest-environment jsdom
 */
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ErrorBoundary } from './ErrorBoundary'

function Page({ broken }: { broken: boolean }): ReactElement {
  if (broken) {
    throw new Error('The page broke.')
  }

  return <p>Healthy page</p>
}

describe('ErrorBoundary', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('clears the error when the reset key changes', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const { rerender } = render(
      <ErrorBoundary resetKey="/broken">
        <Page broken />
      </ErrorBoundary>
    )

    expect(screen.getByText('The page broke.')).toBeInTheDocument()

    rerender(
      <ErrorBoundary resetKey="/healthy">
        <Page broken={false} />
      </ErrorBoundary>
    )

    expect(screen.getByText('Healthy page')).toBeInTheDocument()
  })

  it('keeps showing the error while the reset key stays the same', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const { rerender } = render(
      <ErrorBoundary resetKey="/broken">
        <Page broken />
      </ErrorBoundary>
    )

    rerender(
      <ErrorBoundary resetKey="/broken">
        <Page broken={false} />
      </ErrorBoundary>
    )

    expect(screen.getByText('The page broke.')).toBeInTheDocument()
  })
})
