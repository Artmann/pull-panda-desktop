import { isDraft, original } from '@reduxjs/toolkit'
import isEqualWith from 'lodash/isEqualWith'

// Every sync stamps each row with a fresh `syncedAt`, even when nothing else
// changed, so it can't tell whether a record changed and is left out of the
// comparison.
export function isSameRecord(previous: unknown, next: unknown): boolean {
  return isEqualWith(previous, next, (_previous, _next, key) =>
    key === 'syncedAt' ? true : undefined
  )
}

/**
 * Swaps each incoming record for the stored one with the same id when they are
 * equal, so memoized selectors and components see the same object and skip
 * work. Returns `previous` itself when nothing changed at all.
 */
export function reuseUnchanged<Item extends { id: string }>(
  previous: readonly Item[],
  next: readonly Item[]
): readonly Item[] {
  const previousById = new Map(previous.map((item) => [item.id, item]))

  const reused = next.map((item) => {
    const existing = previousById.get(item.id)

    return existing && isSameRecord(existing, item) ? existing : item
  })

  const isUnchanged =
    reused.length === previous.length &&
    reused.every((item, index) => item === previous[index])

  return isUnchanged ? previous : reused
}

/**
 * Replaces the items of one pull request, keeping every unchanged object and
 * returning `items` itself when the pull request's items did not change.
 */
export function replaceForPullRequest<
  Item extends { id: string; pullRequestId: string }
>(
  items: readonly Item[],
  pullRequestId: string,
  incoming: readonly Item[]
): readonly Item[] {
  const previous = items.filter((item) => item.pullRequestId === pullRequestId)
  const next = reuseUnchanged(previous, incoming)

  if (next === previous) {
    return items
  }

  return [
    ...items.filter((item) => item.pullRequestId !== pullRequestId),
    ...next
  ]
}

// The committed value behind an Immer draft, so stored objects can be compared
// and reused as they are rather than through draft proxies.
export function baseOf<Value>(value: Value): Value {
  return isDraft(value) ? (original(value) ?? value) : value
}
