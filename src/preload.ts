import { contextBridge, ipcRenderer } from 'electron'

import { ipcChannels } from './lib/ipc/channels'
import type { UpdateStatus } from './lib/updates'
import type { ApiConnection } from './main/api/server'
import type { BootstrapData } from './main/bootstrap'
import type {
  LogRecord,
  QueryLogsParams,
  QueryTracesParams,
  TelemetryBatch,
  TelemetryStats,
  TraceDetail,
  TraceSummary
} from './telemetry/types'
import type { DeviceCodeResponse, GitHubUser } from './types/auth'
import type { RendererProductEvent } from './types/product-analytics'
import type { ResourceUpdatedEvent } from './types/ipc-events'
import type { MonitoringData } from './types/syncer-monitoring'
import type { Task, TaskUpdateEvent } from './types/task'

const electronApi = {
  getApiConnection: (): Promise<ApiConnection | null> =>
    ipcRenderer.invoke(ipcChannels.ApiGetConnection),

  getBootstrapData: (): Promise<BootstrapData | null> =>
    ipcRenderer.invoke(ipcChannels.GetBootstrapData),

  onSyncComplete: (callback: () => void): (() => void) => {
    const handler = () => callback()

    ipcRenderer.on(ipcChannels.SyncComplete, handler)

    return () => {
      ipcRenderer.removeListener(ipcChannels.SyncComplete, handler)
    }
  },

  onNavigateTo: (callback: (path: string) => void): (() => void) => {
    const handler = (_event: unknown, path: string) => callback(path)

    ipcRenderer.on(ipcChannels.NavigateTo, handler)

    return () => {
      ipcRenderer.removeListener(ipcChannels.NavigateTo, handler)
    }
  },

  onResourceUpdated: (
    callback: (event: ResourceUpdatedEvent) => void
  ): (() => void) => {
    const handler = (_event: unknown, data: ResourceUpdatedEvent) =>
      callback(data)

    ipcRenderer.on(ipcChannels.ResourceUpdated, handler)

    return () => {
      ipcRenderer.removeListener(ipcChannels.ResourceUpdated, handler)
    }
  },

  getTasks: (): Promise<Task[]> => ipcRenderer.invoke(ipcChannels.GetTasks),

  onTaskUpdate: (callback: (event: TaskUpdateEvent) => void): (() => void) => {
    const handler = (_event: unknown, data: TaskUpdateEvent) => callback(data)

    ipcRenderer.on(ipcChannels.TaskUpdate, handler)

    return () => {
      ipcRenderer.removeListener(ipcChannels.TaskUpdate, handler)
    }
  },

  windowClose: (): Promise<void> => ipcRenderer.invoke(ipcChannels.WindowClose),

  windowMaximize: (): Promise<void> =>
    ipcRenderer.invoke(ipcChannels.WindowMaximize),

  windowMinimize: (): Promise<void> =>
    ipcRenderer.invoke(ipcChannels.WindowMinimize),

  openUrl: (url: string): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(ipcChannels.OpenUrl, url),

  getSyncerStats: (): Promise<MonitoringData> =>
    ipcRenderer.invoke(ipcChannels.GetSyncerStats)
}

const telemetryApi = {
  isEnabled: (): Promise<boolean> =>
    ipcRenderer.invoke(ipcChannels.TelemetryEnabled),

  record: (batch: TelemetryBatch): Promise<void> =>
    ipcRenderer.invoke(ipcChannels.TelemetryRecord, batch),

  queryTraces: (params: QueryTracesParams): Promise<TraceSummary[]> =>
    ipcRenderer.invoke(ipcChannels.TelemetryQueryTraces, params),

  getTrace: (traceId: string): Promise<TraceDetail> =>
    ipcRenderer.invoke(ipcChannels.TelemetryGetTrace, traceId),

  queryLogs: (params: QueryLogsParams): Promise<LogRecord[]> =>
    ipcRenderer.invoke(ipcChannels.TelemetryQueryLogs, params),

  getStats: (): Promise<TelemetryStats> =>
    ipcRenderer.invoke(ipcChannels.TelemetryGetStats)
}

const usageApi = {
  getReportingEnabled: (): Promise<boolean> =>
    ipcRenderer.invoke(ipcChannels.UsageGetReportingEnabled),

  setReportingEnabled: (enabled: boolean): Promise<void> =>
    ipcRenderer.invoke(ipcChannels.UsageSetReportingEnabled, enabled),

  trackEvent: (event: RendererProductEvent): void => {
    ipcRenderer.send(ipcChannels.ProductAnalyticsTrack, event)
  }
}

const updaterApi = {
  check: (): Promise<UpdateStatus | null> =>
    ipcRenderer.invoke(ipcChannels.UpdaterCheck),

  getStatus: (): Promise<UpdateStatus | null> =>
    ipcRenderer.invoke(ipcChannels.UpdaterGetStatus),

  install: (): Promise<UpdateStatus> =>
    ipcRenderer.invoke(ipcChannels.UpdaterInstall),

  onStatusChanged: (callback: (status: UpdateStatus) => void): (() => void) => {
    const handler = (_event: unknown, status: UpdateStatus) => callback(status)

    ipcRenderer.on(ipcChannels.UpdaterStatusChanged, handler)

    return () => {
      ipcRenderer.removeListener(ipcChannels.UpdaterStatusChanged, handler)
    }
  }
}

const authApi = {
  requestDeviceCode: (): Promise<DeviceCodeResponse> =>
    ipcRenderer.invoke(ipcChannels.AuthRequestDeviceCode),

  pollForToken: (
    deviceCode: string,
    interval: number
  ): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(ipcChannels.AuthPollToken, deviceCode, interval),

  clearToken: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(ipcChannels.AuthClearToken),

  openUrl: (url: string): Promise<{ success: boolean }> =>
    ipcRenderer.invoke(ipcChannels.AuthOpenUrl, url),

  getUser: (): Promise<GitHubUser | null> =>
    ipcRenderer.invoke(ipcChannels.AuthGetUser),

  // Fires when GitHub rejects the stored token, so the app can ask the user
  // to sign in again.
  onSessionExpired: (callback: () => void): (() => void) => {
    const handler = () => callback()

    ipcRenderer.on(ipcChannels.AuthSessionExpired, handler)

    return () => {
      ipcRenderer.removeListener(ipcChannels.AuthSessionExpired, handler)
    }
  }
}

contextBridge.exposeInMainWorld('electron', electronApi)
contextBridge.exposeInMainWorld('auth', authApi)
contextBridge.exposeInMainWorld('telemetry', telemetryApi)
contextBridge.exposeInMainWorld('updater', updaterApi)
contextBridge.exposeInMainWorld('usage', usageApi)

// TypeScript declarations for the exposed API
declare global {
  interface Window {
    auth: typeof authApi
    electron: typeof electronApi
    telemetry: typeof telemetryApi
    updater: typeof updaterApi
    usage: typeof usageApi
  }
}
