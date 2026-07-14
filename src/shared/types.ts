/**
 * Shared domain + IPC types.
 *
 * This module MUST stay free of any Node / Electron / Playwright imports so it
 * can be imported from the renderer (contextIsolated, no node integration) as
 * well as from the main process and the engine.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Capture records (what gets written to requests.ndjson)
// ─────────────────────────────────────────────────────────────────────────────

export type RecordKind = 'request' | 'response' | 'failure'

/** Playwright resource type, kept loose so new types don't break us. */
export type ResourceType =
  | 'document'
  | 'stylesheet'
  | 'image'
  | 'media'
  | 'font'
  | 'script'
  | 'texttrack'
  | 'xhr'
  | 'fetch'
  | 'eventsource'
  | 'websocket'
  | 'manifest'
  | 'other'

export interface RequestRecord {
  kind: RecordKind
  /** Stable id linking a request to its response/failure. */
  id: string
  ts: number
  method: string
  url: string
  resourceType: ResourceType
  /** Present on request records. */
  requestHeaders?: Record<string, string>
  postData?: string | null
  /** Present on response records. */
  status?: number
  statusText?: string
  responseHeaders?: Record<string, string>
  /** Path (relative to the run dir) of the dumped body, if any. */
  bodyFile?: string
  bodyBytes?: number
  mimeType?: string
  /** Present on failure records. */
  errorText?: string
  fromCache?: boolean
}

// ─────────────────────────────────────────────────────────────────────────────
// WebSocket records (websockets.ndjson)
// ─────────────────────────────────────────────────────────────────────────────

export type WsEventType = 'open' | 'close' | 'frame-sent' | 'frame-received' | 'error'

export interface WsRecord {
  kind: 'ws'
  socketId: string
  type: WsEventType
  ts: number
  url?: string
  /** For frame events. */
  payload?: string
  payloadBytes?: number
  opcode?: 'text' | 'binary'
  errorText?: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Endpoint map
// ─────────────────────────────────────────────────────────────────────────────

export interface Endpoint {
  /** Stable key: METHOD + normalized path. */
  key: string
  method: string
  host: string
  /** Normalized path with ids collapsed to :id / :uuid / etc. */
  normalizedPath: string
  resourceType: ResourceType
  /** Most recent status seen. */
  status: number
  /** Set of distinct statuses seen. */
  statuses: number[]
  count: number
  firstSeen: number
  lastSeen: number
  /** One concrete example URL. */
  sampleUrl: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Settings
// ─────────────────────────────────────────────────────────────────────────────

export interface CaptureSettings {
  saveBodies: boolean
  maxBodyBytes: number
  redact: boolean
  headless: boolean
  userAgent?: string
  locale?: string
  timezoneId?: string
  hostFilter?: string
  urlFilter?: string
}

export const DEFAULT_SETTINGS: CaptureSettings = {
  saveBodies: true,
  maxBodyBytes: 5 * 1024 * 1024,
  redact: true,
  headless: false,
  userAgent: undefined,
  locale: undefined,
  timezoneId: undefined,
  hostFilter: undefined,
  urlFilter: undefined
}

// ─────────────────────────────────────────────────────────────────────────────
// Projects & runs (persisted to disk)
// ─────────────────────────────────────────────────────────────────────────────

export interface Project {
  slug: string
  name: string
  baseUrl: string
  createdAt: number
  settings: CaptureSettings
}

export interface RunMeta {
  id: string
  projectSlug: string
  dir: string
  baseUrl: string
  startedAt: number
  endedAt?: number
  scrubbed: boolean
  stats: CaptureStats
}

export interface CaptureStats {
  requests: number
  responses: number
  failures: number
  endpoints: number
  wsFrames: number
  bytes: number
}

export const EMPTY_STATS: CaptureStats = {
  requests: 0,
  responses: 0,
  failures: 0,
  endpoints: 0,
  wsFrames: 0,
  bytes: 0
}

// ─────────────────────────────────────────────────────────────────────────────
// Live events emitted by a CaptureSession (and pushed to the renderer)
// ─────────────────────────────────────────────────────────────────────────────

export interface CaptureEventMap {
  request: RequestRecord
  response: RequestRecord
  failure: RequestRecord
  'endpoint-new': Endpoint
  'endpoint-update': Endpoint
  'ws-frame': WsRecord
  stats: CaptureStats
  started: { runId: string; dir: string }
  stopped: { runId: string; stats: CaptureStats }
  error: { message: string }
}

export type CaptureEventName = keyof CaptureEventMap

/**
 * Envelope pushed over IPC to the renderer for any live event. Modeled as a
 * discriminated union over `name` so `switch (evt.name)` narrows `evt.data`.
 */
export type CaptureEventEnvelope = {
  [K in CaptureEventName]: { runId: string; name: K; data: CaptureEventMap[K] }
}[CaptureEventName]

// ─────────────────────────────────────────────────────────────────────────────
// IPC request/response payloads
// ─────────────────────────────────────────────────────────────────────────────

export interface StartCaptureArgs {
  url: string
  projectSlug?: string
  settings: CaptureSettings
}

export interface StartCaptureResult {
  runId: string
  dir: string
}

export type ExportFormat = 'endpoints-json' | 'endpoints-csv' | 'requests-ndjson'

export interface LoadedRun {
  meta: RunMeta
  endpoints: Endpoint[]
  requests: RequestRecord[]
  ws: WsRecord[]
}

export interface AppInfo {
  name: string
  version: string
  description: string
  /** data:URI of the app icon, so the renderer can show it under the CSP. */
  iconDataUrl: string
  versions: {
    electron: string
    chromium: string
    node: string
    v8: string
  }
}

/** The typed API exposed to the renderer via the preload contextBridge. */
export interface InspectorApi {
  ping(): Promise<string>
  getAppInfo(): Promise<AppInfo>

  listProjects(): Promise<Project[]>
  createProject(input: { name: string; baseUrl: string }): Promise<Project>
  updateProjectSettings(slug: string, settings: CaptureSettings): Promise<Project>
  deleteProject(slug: string): Promise<void>

  listRuns(projectSlug: string): Promise<RunMeta[]>
  loadRun(runId: string): Promise<LoadedRun>
  deleteRun(runId: string): Promise<void>

  startCapture(args: StartCaptureArgs): Promise<StartCaptureResult>
  stopCapture(runId: string): Promise<{ stats: CaptureStats }>

  analyzeRun(runId: string): Promise<LoadedRun>
  scrubRun(runId: string): Promise<RunMeta>
  exportRun(runId: string, format: ExportFormat): Promise<{ path: string }>

  openPath(path: string): Promise<void>
  revealInFinder(path: string): Promise<void>
  readBody(runId: string, bodyFile: string): Promise<string>

  /** Subscribe to live capture events. Returns an unsubscribe fn. */
  onCaptureEvent(cb: (evt: CaptureEventEnvelope) => void): () => void

  /** Fired when the user picks "About Network Inspector" from the app menu. */
  onMenuAbout(cb: () => void): () => void
}

// ─────────────────────────────────────────────────────────────────────────────
// IPC channel names (single source of truth for main + preload)
// ─────────────────────────────────────────────────────────────────────────────

export const IPC = {
  ping: 'app:ping',
  getAppInfo: 'app:info',
  menuAbout: 'menu:about',
  listProjects: 'projects:list',
  createProject: 'projects:create',
  updateProjectSettings: 'projects:updateSettings',
  deleteProject: 'projects:delete',
  listRuns: 'runs:list',
  loadRun: 'runs:load',
  deleteRun: 'runs:delete',
  startCapture: 'capture:start',
  stopCapture: 'capture:stop',
  analyzeRun: 'runs:analyze',
  scrubRun: 'runs:scrub',
  exportRun: 'runs:export',
  openPath: 'shell:openPath',
  revealInFinder: 'shell:reveal',
  readBody: 'runs:readBody',
  captureEvent: 'capture:event'
} as const
