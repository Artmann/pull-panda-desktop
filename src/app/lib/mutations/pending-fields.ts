import type { PullRequest } from '@/types/pull-request'
import type { Comment, ReviewThread } from '@/types/pull-request-details'

// While a mutation is waiting on GitHub, the store holds a value the main
// process has not seen yet. A sync that broadcasts in the meantime carries the
// old value, and applying it would flick the UI back and forward again. Each
// mutation registers the fields it changes here, and incoming sync events keep
// the local value of every field that is still pending.

export interface PendingField {
  // The record, like `pullRequest:<id>`.
  entity: string
  field: string
}

// Counts per field, so overlapping mutations of the same field keep it pending
// until the last one settles.
const pending = new Map<string, Map<string, number>>()

export const pendingEntities = {
  comment: (commentId: string) => `comment:${commentId}`,
  pendingReview: (pullRequestId: string) => `pendingReview:${pullRequestId}`,
  pullRequest: (pullRequestId: string) => `pullRequest:${pullRequestId}`,
  reviewThread: (gitHubId: string) => `reviewThread:${gitHubId}`
}

export const pendingFields = {
  comment: (commentId: string, field: keyof Comment): PendingField => ({
    entity: pendingEntities.comment(commentId),
    field
  }),
  // A pending review is created and deleted as a whole, so the entire record
  // is the field.
  pendingReview: (pullRequestId: string): PendingField => ({
    entity: pendingEntities.pendingReview(pullRequestId),
    field: 'review'
  }),
  pullRequest: (
    pullRequestId: string,
    field: keyof PullRequest
  ): PendingField => ({
    entity: pendingEntities.pullRequest(pullRequestId),
    field
  }),
  reviewThread: (
    gitHubId: string,
    field: keyof ReviewThread
  ): PendingField => ({
    entity: pendingEntities.reviewThread(gitHubId),
    field
  })
}

/** The fields of `entity` that a mutation is still saving. */
export function pendingFieldsOf(entity: string): string[] {
  return [...(pending.get(entity)?.keys() ?? [])]
}

/**
 * Marks `fields` as pending and returns a function that releases them. The
 * release is idempotent, so calling it twice never releases another
 * mutation's claim on the same field.
 */
export function registerPendingFields(
  fields: ReadonlyArray<PendingField>
): () => void {
  for (const { entity, field } of fields) {
    const counts = pending.get(entity) ?? new Map<string, number>()

    counts.set(field, (counts.get(field) ?? 0) + 1)
    pending.set(entity, counts)
  }

  let released = false

  return () => {
    if (released) {
      return
    }

    released = true

    for (const { entity, field } of fields) {
      const counts = pending.get(entity)
      const count = counts?.get(field) ?? 0

      if (!counts || count === 0) {
        continue
      }

      if (count === 1) {
        counts.delete(field)
      } else {
        counts.set(field, count - 1)
      }

      if (counts.size === 0) {
        pending.delete(entity)
      }
    }
  }
}

/**
 * `incoming` with the local value of every pending field of `entity` kept.
 * Returns `incoming` itself when nothing is pending, so unchanged records keep
 * their identity.
 */
export function keepPendingFields<Record extends object>(
  entity: string,
  incoming: Record,
  local: Record | undefined
): Record {
  if (!local) {
    return incoming
  }

  const fields = pendingFieldsOf(entity)

  if (fields.length === 0) {
    return incoming
  }

  const kept: Partial<Record> = {}

  for (const field of fields) {
    if (field in local) {
      const key = field as keyof Record

      kept[key] = local[key]
    }
  }

  return { ...incoming, ...kept }
}
