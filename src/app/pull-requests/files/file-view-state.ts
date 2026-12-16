import type { DiffLayout } from '../diffs/PierreDiff'

/**
 * What the reviewer did to one file card. The files list is virtualized, so a
 * card unmounts when it scrolls far enough away; keeping this outside the card
 * means it comes back the way it was left.
 */
export interface FileViewState {
  collapsed: boolean
  layoutOverride: DiffLayout | null
  // Set once the diff has rendered, so a remounted card renders it straight
  // away instead of waiting in the lazy queue again.
  rendered: boolean
}

export type FileViewStates = Readonly<Record<string, FileViewState>>

export const defaultFileViewState: FileViewState = {
  collapsed: false,
  layoutOverride: null,
  rendered: false
}

export function fileViewStateKey(
  pullRequestId: string,
  filePath: string
): string {
  return JSON.stringify([pullRequestId, filePath])
}

export function getFileViewState(
  states: FileViewStates,
  key: string
): FileViewState {
  return states[key] ?? defaultFileViewState
}

/**
 * Applies `change` to one file's state. Returns `states` itself when nothing
 * changes, so marking an already rendered file again doesn't re-render the
 * list.
 */
export function updateFileViewState(
  states: FileViewStates,
  key: string,
  change: Partial<FileViewState>
): FileViewStates {
  const previous = getFileViewState(states, key)
  const next = { ...previous, ...change }

  if (
    next.collapsed === previous.collapsed &&
    next.layoutOverride === previous.layoutOverride &&
    next.rendered === previous.rendered
  ) {
    return states
  }

  return { ...states, [key]: next }
}
