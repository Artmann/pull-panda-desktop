import { Context, Effect, Fiber, Layer, Ref, Schedule } from 'effect'
import { and, eq, inArray, isNull } from 'drizzle-orm'

import { checks, pullRequests } from '../../database/schema'
import { SyncerAlreadyRunningError, SyncerNotStartedError } from '../errors'
import type { MonitoringData } from '../../types/syncer-monitoring'
import { deletePullRequestData } from '../operations/delete-pull-request'
import { syncChecks } from '../operations/sync-checks'
import {
  interruptAllInFlightDetails,
  syncPullRequestDetails
} from '../operations/sync-pull-request-details'
import {
  isFinishedState,
  planActiveChecksSync,
  type ActivePullRequest
} from './active-pull-requests'
import { Database } from './database'
import { EtagStore } from './etag-store'
import { GitHubGraphQL } from './github-graphql'
import { GitHubRest } from './github-rest'
import { ResourceEventBus } from './resource-event-bus'
import { SyncRecorder } from './sync-recorder'

// Intervals while the window has focus, and while it is in the background.
// Nobody is watching a background window, so there is no point in spending
// requests and CPU on 2-second refreshes.
const focusedPullRequestIntervalMs = { background: 30_000, foreground: 2000 }
const activeWithRunningChecksIntervalMs = {
  background: 30_000,
  foreground: 2000
}
const activeWithoutRunningChecksIntervalMs = {
  background: 60_000,
  foreground: 10_000
}
const idleTickMs = 1000

interface FocusedPullRequest {
  id: string
  lastSyncedAt: number
}

interface SyncerState {
  activePullRequests: Map<string, ActivePullRequest>
  focusedPullRequest: FocusedPullRequest | null
  isWindowFocused: boolean
}

const initialState: SyncerState = {
  activePullRequests: new Map(),
  focusedPullRequest: null,
  isWindowFocused: true
}

function intervalFor(
  intervals: { background: number; foreground: number },
  state: SyncerState
): number {
  return state.isWindowFocused ? intervals.foreground : intervals.background
}

export class BackgroundSyncer extends Context.Tag('sync/BackgroundSyncer')<
  BackgroundSyncer,
  {
    readonly start: Effect.Effect<void, SyncerAlreadyRunningError>
    readonly stop: Effect.Effect<void, SyncerNotStartedError>
    // Forgets the active and focused pull requests, e.g. after sign-out.
    readonly reset: Effect.Effect<void>
    readonly markPullRequestActive: (
      pullRequestId: string
    ) => Effect.Effect<void>
    readonly setFocusedPullRequest: (
      pullRequestId: string | null
    ) => Effect.Effect<void>
    readonly getFocusedPullRequestId: Effect.Effect<string | null>
    readonly getActivePullRequestIds: Effect.Effect<Set<string>>
    readonly getMonitoringData: Effect.Effect<MonitoringData>
    readonly setWindowFocused: (isFocused: boolean) => Effect.Effect<void>
  }
>() {}

type SyncerEnv =
  | Database
  | GitHubGraphQL
  | GitHubRest
  | EtagStore
  | ResourceEventBus
  | SyncRecorder

export const BackgroundSyncerLive: Layer.Layer<
  BackgroundSyncer,
  never,
  SyncerEnv
> = Layer.effect(
  BackgroundSyncer,
  Effect.gen(function* () {
    const database = yield* Database
    const eventBus = yield* ResourceEventBus
    const recorder = yield* SyncRecorder
    const context = yield* Effect.context<SyncerEnv>()

    const stateRef = yield* Ref.make<SyncerState>(initialState)
    const fiberRef = yield* Ref.make<Fiber.RuntimeFiber<unknown, never> | null>(
      null
    )

    const updateActiveIdsSnapshot = Effect.gen(function* () {
      const state = yield* Ref.get(stateRef)

      yield* recorder.setActivePullRequestIds(
        Array.from(state.activePullRequests.keys())
      )
    })

    const runFocusedSync = Effect.gen(function* () {
      const state = yield* Ref.get(stateRef)
      const focused = state.focusedPullRequest

      if (!focused) {
        return
      }

      const now = Date.now()

      if (
        now - focused.lastSyncedAt <
        intervalFor(focusedPullRequestIntervalMs, state)
      ) {
        return
      }

      const row = yield* database
        .use('backgroundSyncer.focused.lookup', (db) =>
          db
            .select()
            .from(pullRequests)
            .where(eq(pullRequests.id, focused.id))
            .get()
        )
        .pipe(Effect.catchAll(() => Effect.succeed(undefined)))

      if (!row) {
        yield* Ref.update(
          stateRef,
          (current): SyncerState => ({
            ...current,
            focusedPullRequest: null
          })
        )

        return
      }

      const syncId = yield* recorder.nextSyncId
      const syncStart = Date.now()

      const result = yield* syncPullRequestDetails({
        pullRequestId: focused.id,
        owner: row.repositoryOwner,
        repositoryName: row.repositoryName,
        pullNumber: row.number
      })

      if (result.notFound) {
        yield* deletePullRequestData(focused.id).pipe(
          Effect.catchAll((error) =>
            Effect.logError(
              `[BackgroundSyncer] Failed to delete inaccessible PR ${focused.id}: ${String(error)}`
            )
          )
        )

        yield* Ref.update(
          stateRef,
          (current): SyncerState => ({
            ...current,
            focusedPullRequest: null
          })
        )

        yield* eventBus.emitPullRequestUpdates(focused.id)

        yield* recorder.recordSync({
          id: syncId,
          timestamp: syncStart,
          duration: Date.now() - syncStart,
          resourceType: 'details',
          resourceId: focused.id,
          success: false,
          error: 'PR not found on GitHub'
        })

        yield* recorder.recordRateLimitSnapshot

        return
      }

      const success = result.errors.length === 0
      const errorText = success ? undefined : result.errors[0]

      yield* Ref.update(stateRef, (current) => {
        if (!current.focusedPullRequest) {
          return current
        }

        return {
          ...current,
          focusedPullRequest: {
            ...current.focusedPullRequest,
            lastSyncedAt: Date.now()
          }
        }
      })

      yield* eventBus.emitPullRequestUpdates(focused.id)

      yield* recorder.recordSync({
        id: syncId,
        timestamp: syncStart,
        duration: Date.now() - syncStart,
        resourceType: 'details',
        resourceId: focused.id,
        success,
        error: success ? undefined : errorText
      })

      yield* recorder.recordRateLimitSnapshot
    })

    const runOneActiveCheckSync = (item: {
      activePr: ActivePullRequest
      owner: string
      pullNumber: number
      pullRequestId: string
      repositoryName: string
    }) =>
      Effect.gen(function* () {
        const syncId = yield* recorder.nextSyncId
        const syncStart = Date.now()

        const outcome = yield* Effect.either(
          syncChecks({
            pullRequestId: item.pullRequestId,
            owner: item.owner,
            repositoryName: item.repositoryName,
            pullNumber: item.pullNumber
          })
        )

        let hasRunning: boolean | null = null

        if (outcome._tag === 'Right') {
          const runningChecks = yield* database
            .use('backgroundSyncer.runningChecks', (db) =>
              db
                .select()
                .from(checks)
                .where(
                  and(
                    eq(checks.pullRequestId, item.pullRequestId),
                    isNull(checks.deletedAt),
                    inArray(checks.state, ['in_progress', 'queued'])
                  )
                )
                .all()
            )
            .pipe(Effect.catchAll(() => Effect.succeed([])))

          hasRunning = runningChecks.length > 0

          yield* eventBus.emitChecksUpdate(item.pullRequestId)
        }

        // Always advance lastSyncedAt — including on failure — so the next
        // attempt respects the normal active-PR interval rather than retrying
        // every idle tick.
        yield* Ref.update(stateRef, (current) => {
          const next = new Map(current.activePullRequests)
          const existing = next.get(item.pullRequestId)

          if (existing) {
            next.set(item.pullRequestId, {
              ...existing,
              lastSyncedAt: Date.now(),
              hasRunningChecks:
                hasRunning === null ? existing.hasRunningChecks : hasRunning
            })
          }

          return { ...current, activePullRequests: next }
        })

        const success = outcome._tag === 'Right'
        const errorText =
          outcome._tag === 'Left'
            ? `${outcome.left._tag}: ${JSON.stringify(outcome.left)}`
            : undefined

        yield* recorder.recordSync({
          id: syncId,
          timestamp: syncStart,
          duration: Date.now() - syncStart,
          resourceType: 'checks',
          resourceId: item.pullRequestId,
          success,
          error: errorText
        })

        yield* recorder.recordRateLimitSnapshot
      })

    const runActiveChecksSync = Effect.gen(function* () {
      const state = yield* Ref.get(stateRef)

      const plan = planActiveChecksSync({
        activePullRequests: state.activePullRequests,
        focusedPullRequestId: state.focusedPullRequest?.id ?? null,
        intervals: {
          withRunningChecks: activeWithRunningChecksIntervalMs,
          withoutRunningChecks: activeWithoutRunningChecksIntervalMs
        },
        isWindowFocused: state.isWindowFocused,
        now: Date.now()
      })

      const candidates: Array<{
        activePr: ActivePullRequest
        owner: string
        pullNumber: number
        pullRequestId: string
        repositoryName: string
      }> = []

      const removableIds = [...plan.expiredIds]

      for (const pullRequestId of plan.dueIds) {
        const activePr = state.activePullRequests.get(pullRequestId)

        const row = yield* database
          .use('backgroundSyncer.active.lookup', (db) =>
            db
              .select()
              .from(pullRequests)
              .where(eq(pullRequests.id, pullRequestId))
              .get()
          )
          .pipe(Effect.catchAll(() => Effect.succeed(undefined)))

        // Merged and closed pull requests don't get new check runs worth
        // polling for.
        if (!activePr || !row || isFinishedState(row.state)) {
          removableIds.push(pullRequestId)
          continue
        }

        candidates.push({
          activePr,
          owner: row.repositoryOwner,
          pullNumber: row.number,
          pullRequestId,
          repositoryName: row.repositoryName
        })
      }

      if (removableIds.length > 0) {
        yield* Ref.update(stateRef, (current) => {
          const next = new Map(current.activePullRequests)

          for (const id of removableIds) {
            next.delete(id)
          }

          return { ...current, activePullRequests: next }
        })

        yield* updateActiveIdsSnapshot
      }

      yield* Effect.forEach(candidates, runOneActiveCheckSync, {
        concurrency: 3,
        discard: true
      })
    })

    const tick = Effect.gen(function* () {
      yield* runFocusedSync
      yield* runActiveChecksSync
    }).pipe(Effect.catchAllCause((cause) => Effect.logError(cause)))

    const loop = Effect.provide(
      Effect.repeat(tick, Schedule.spaced(`${idleTickMs} millis`)),
      context
    )

    return {
      start: Effect.gen(function* () {
        const existing = yield* Ref.get(fiberRef)

        if (existing) {
          return yield* Effect.fail(new SyncerAlreadyRunningError({}))
        }

        const fiber = yield* Effect.forkDaemon(loop)

        yield* Ref.set(fiberRef, fiber)
        yield* Effect.logInfo('[BackgroundSyncer] Started')
      }),

      stop: Effect.gen(function* () {
        const existing = yield* Ref.get(fiberRef)

        if (!existing) {
          return yield* Effect.fail(new SyncerNotStartedError({}))
        }

        yield* Fiber.interrupt(existing)
        yield* interruptAllInFlightDetails
        yield* Ref.set(fiberRef, null)
        yield* Effect.logInfo('[BackgroundSyncer] Stopped')
      }),

      reset: Effect.gen(function* () {
        yield* Ref.update(stateRef, (current) => ({
          ...initialState,
          isWindowFocused: current.isWindowFocused
        }))
        yield* updateActiveIdsSnapshot
      }),

      markPullRequestActive: (pullRequestId) =>
        Effect.gen(function* () {
          let added = false

          yield* Ref.update(stateRef, (current) => {
            const next = new Map(current.activePullRequests)
            const existing = next.get(pullRequestId)

            added = !existing

            next.set(pullRequestId, {
              hasRunningChecks: existing?.hasRunningChecks ?? false,
              id: pullRequestId,
              lastSyncedAt: existing?.lastSyncedAt ?? 0,
              lastViewedAt: Date.now()
            })

            return { ...current, activePullRequests: next }
          })

          if (added) {
            yield* updateActiveIdsSnapshot
          }
        }),

      // Switching focus counts as viewing both the pull request being left
      // and the one being opened, so neither expires straight away.
      setFocusedPullRequest: (pullRequestId) =>
        Ref.update(stateRef, (current) => {
          const previousId = current.focusedPullRequest?.id ?? null

          if (previousId === pullRequestId) {
            return current
          }

          const now = Date.now()
          const activePullRequests = new Map(current.activePullRequests)

          for (const id of [previousId, pullRequestId]) {
            const existing =
              id === null ? undefined : activePullRequests.get(id)

            if (existing) {
              activePullRequests.set(existing.id, {
                ...existing,
                lastViewedAt: now
              })
            }
          }

          return {
            ...current,
            activePullRequests,
            focusedPullRequest:
              pullRequestId === null
                ? null
                : { id: pullRequestId, lastSyncedAt: 0 }
          }
        }),

      getFocusedPullRequestId: Effect.map(
        Ref.get(stateRef),
        (state) => state.focusedPullRequest?.id ?? null
      ),

      getActivePullRequestIds: Effect.map(
        Ref.get(stateRef),
        (state) => new Set(state.activePullRequests.keys())
      ),

      getMonitoringData: recorder.getMonitoringData,

      setWindowFocused: (isFocused) =>
        Ref.update(stateRef, (current) => ({
          ...current,
          isWindowFocused: isFocused
        }))
    }
  })
)
