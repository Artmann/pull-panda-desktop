/**
 * @vitest-environment jsdom
 */
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderStartupError } from './startup-error'

describe('renderStartupError', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('explains the failure and reloads the window when asked', async () => {
    const reload = vi.fn()

    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      ...window.location,
      reload
    })

    document.body.innerHTML = '<div id="root"></div>'

    act(() => {
      renderStartupError(new Error('Could not read the database.'))
    })

    expect(
      screen.getByRole('heading', { name: 'Pull Panda could not start' })
    ).toBeInTheDocument()
    expect(screen.getByText('Could not read the database.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Reload' }))

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('falls back to a general message when the error has none', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    document.body.innerHTML = '<div id="root"></div>'

    act(() => {
      renderStartupError('boom')
    })

    expect(
      screen.getByText('Something went wrong while loading your data.')
    ).toBeInTheDocument()
  })
})
