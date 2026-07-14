/**
 * Preload: exposes a minimal, typed API to the renderer via the contextBridge.
 * The renderer has no Node integration — this is its only channel to the main
 * process.
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  CaptureEventEnvelope,
  CaptureSettings,
  ExportFormat,
  InspectorApi,
  StartCaptureArgs
} from '@shared/types'
import { IPC } from '@shared/types'

const api: InspectorApi = {
  ping: () => ipcRenderer.invoke(IPC.ping),
  getAppInfo: () => ipcRenderer.invoke(IPC.getAppInfo),

  listProjects: () => ipcRenderer.invoke(IPC.listProjects),
  createProject: (input) => ipcRenderer.invoke(IPC.createProject, input),
  updateProjectSettings: (slug: string, settings: CaptureSettings) =>
    ipcRenderer.invoke(IPC.updateProjectSettings, slug, settings),
  deleteProject: (slug: string) => ipcRenderer.invoke(IPC.deleteProject, slug),

  listRuns: (projectSlug: string) => ipcRenderer.invoke(IPC.listRuns, projectSlug),
  loadRun: (runId: string) => ipcRenderer.invoke(IPC.loadRun, runId),
  deleteRun: (runId: string) => ipcRenderer.invoke(IPC.deleteRun, runId),

  startCapture: (args: StartCaptureArgs) => ipcRenderer.invoke(IPC.startCapture, args),
  stopCapture: (runId: string) => ipcRenderer.invoke(IPC.stopCapture, runId),

  analyzeRun: (runId: string) => ipcRenderer.invoke(IPC.analyzeRun, runId),
  scrubRun: (runId: string) => ipcRenderer.invoke(IPC.scrubRun, runId),
  exportRun: (runId: string, format: ExportFormat) =>
    ipcRenderer.invoke(IPC.exportRun, runId, format),

  openPath: (path: string) => ipcRenderer.invoke(IPC.openPath, path),
  revealInFinder: (path: string) => ipcRenderer.invoke(IPC.revealInFinder, path),
  readBody: (runId: string, bodyFile: string) =>
    ipcRenderer.invoke(IPC.readBody, runId, bodyFile),

  onCaptureEvent: (cb: (evt: CaptureEventEnvelope) => void) => {
    const listener = (_e: IpcRendererEvent, envelope: CaptureEventEnvelope): void => cb(envelope)
    ipcRenderer.on(IPC.captureEvent, listener)
    return () => ipcRenderer.removeListener(IPC.captureEvent, listener)
  },

  onMenuAbout: (cb: () => void) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.menuAbout, listener)
    return () => ipcRenderer.removeListener(IPC.menuAbout, listener)
  }
}

contextBridge.exposeInMainWorld('inspector', api)
