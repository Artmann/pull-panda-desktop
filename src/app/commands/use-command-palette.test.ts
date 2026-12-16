/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { commandRegistry } from './registry'
import type { Command, CommandContext } from './types'
import { useCommandPalette } from './use-command-palette'

const mockContext: CommandContext = {
  pullRequest: undefined,
  pullRequestDetails: undefined,
  selectedComment: undefined,
  selectedFile: undefined,
  view: 'home'
}

vi.mock('./context', () => ({
  useCommandContext: () => ({ context: mockContext })
}))

const command: Command = {
  execute: vi.fn(),
  group: 'app',
  id: 'test.palette-command',
  isAvailable: () => true,
  label: 'Test command'
}

describe('useCommandPalette', () => {
  beforeEach(() => {
    commandRegistry.register(command)
  })

  afterEach(() => {
    commandRegistry.unregister(command.id)
    vi.restoreAllMocks()
  })

  it('only lists the available commands while the palette is open', () => {
    const listAvailable = vi.spyOn(commandRegistry, 'listAvailable')

    const { rerender, result } = renderHook(() => useCommandPalette())

    rerender()

    expect({
      calls: listAvailable.mock.calls.length,
      commands: result.current.filteredCommands
    }).toEqual({ calls: 0, commands: [] })

    act(() => {
      result.current.setOpen(true)
    })

    expect({
      calls: listAvailable.mock.calls,
      commands: result.current.filteredCommands
    }).toEqual({ calls: [[mockContext]], commands: [command] })
  })
})
