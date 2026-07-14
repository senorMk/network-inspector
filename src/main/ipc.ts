/**
 * IPC handlers: the bridge between the renderer's typed API and the engine /
 * store. Live CaptureSession events are forwarded to the renderer over the
 * `capture:event` channel as CaptureEventEnvelope messages.
 */

import { app, ipcMain, nativeImage, shell, type BrowserWindow } from 'electron'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join, normalize } from 'node:path'
import type {
  AppInfo,
  CaptureEventEnvelope,
  CaptureEventName,
  CaptureStats,
  ExportFormat,
  LoadedRun,
  RunMeta,
  StartCaptureArgs,
  StartCaptureResult
} from '@shared/types'
import { IPC } from '@shared/types'
import { CaptureSession } from '@engine/capture.js'
import { analyzeRun, readNdjson } from '@engine/analyze.js'
import { scrubRun } from '@engine/scrub.js'
import { toCsv } from '@engine/endpoints.js'
import type { Endpoint, RequestRecord, WsRecord } from '@shared/types'
import { Store } from './store.js'

const FORWARDED_EVENTS: CaptureEventName[] = [
  'request',
  'response',
  'failure',
  'endpoint-new',
  'endpoint-update',
  'ws-frame',
  'stats',
  'started',
  'stopped',
  'error'
]

export interface IpcContext {
  /** Absolute path to the app icon PNG, for the About dialog. */
  iconPath: string
  description: string
}

export function registerIpc(
  store: Store,
  getWindow: () => BrowserWindow | null,
  ctx: IpcContext
): void {
  const sessions = new Map<string, CaptureSession>()

  const push = (envelope: CaptureEventEnvelope): void => {
    getWindow()?.webContents.send(IPC.captureEvent, envelope)
  }

  const handle = <T>(channel: string, fn: (...args: never[]) => Promise<T> | T): void => {
    ipcMain.handle(channel, (_e, ...args) => fn(...(args as never[])))
  }

  handle(IPC.ping, () => 'pong')

  handle(IPC.getAppInfo, (): AppInfo => {
    let iconDataUrl = ''
    if (existsSync(ctx.iconPath)) {
      const img = nativeImage.createFromPath(ctx.iconPath)
      if (!img.isEmpty()) iconDataUrl = img.toDataURL()
    }
    return {
      name: app.getName(),
      version: app.getVersion(),
      description: ctx.description,
      iconDataUrl,
      versions: {
        electron: process.versions.electron ?? '',
        chromium: process.versions.chrome ?? '',
        node: process.versions.node ?? '',
        v8: process.versions.v8 ?? ''
      }
    }
  })

  // ── Projects ───────────────────────────────────────────────────────────
  handle(IPC.listProjects, () => store.listProjects())
  handle(IPC.createProject, (input: { name: string; baseUrl: string }) =>
    store.createProject(input)
  )
  handle(IPC.updateProjectSettings, (slug: string, settings) =>
    store.updateProjectSettings(slug, settings)
  )
  handle(IPC.deleteProject, (slug: string) => store.deleteProject(slug))

  // ── Runs ───────────────────────────────────────────────────────────────
  handle(IPC.listRuns, (slug: string) => store.listRuns(slug))
  handle(IPC.loadRun, (runId: string) => loadRun(store, runId))
  handle(IPC.deleteRun, (runId: string) => store.deleteRun(runId))

  handle(IPC.analyzeRun, async (runId: string): Promise<LoadedRun> => {
    const meta = await store.readRunMeta(runId)
    if (!meta) throw new Error(`Run not found: ${runId}`)
    const result = await analyzeRun(meta.dir)
    return { meta, ...result }
  })

  handle(IPC.scrubRun, async (runId: string): Promise<RunMeta> => {
    const meta = await store.readRunMeta(runId)
    if (!meta) throw new Error(`Run not found: ${runId}`)
    await scrubRun(meta.dir)
    return store.markScrubbed(runId)
  })

  handle(IPC.exportRun, (runId: string, format: ExportFormat) =>
    exportRun(store, runId, format)
  )

  // ── Capture lifecycle ────────────────────────────────────────────────────
  handle(IPC.startCapture, async (args: StartCaptureArgs): Promise<StartCaptureResult> => {
    const slug = args.projectSlug || 'default'
    const ts = Date.now()
    const meta = await store.createRun(slug, args.url, ts)

    const session = new CaptureSession({
      runId: meta.id,
      dir: meta.dir,
      url: args.url,
      settings: args.settings
    })
    sessions.set(meta.id, session)

    for (const name of FORWARDED_EVENTS) {
      session.on(name, (data) => push({ runId: meta.id, name, data } as CaptureEventEnvelope))
    }
    session.on('stopped', (data) => {
      void store.finalizeRun(meta.id, Date.now(), data.stats)
      sessions.delete(meta.id)
    })

    // Fire-and-forget start; errors surface as `error` events.
    session.start().catch((err) => {
      push({
        runId: meta.id,
        name: 'error',
        data: { message: (err as Error).message }
      })
    })

    return { runId: meta.id, dir: meta.dir }
  })

  handle(IPC.stopCapture, async (runId: string): Promise<{ stats: CaptureStats }> => {
    const session = sessions.get(runId)
    if (!session) {
      const meta = await store.readRunMeta(runId)
      return { stats: meta?.stats ?? { requests: 0, responses: 0, failures: 0, endpoints: 0, wsFrames: 0, bytes: 0 } }
    }
    const stats = await session.stop()
    return { stats }
  })

  // ── Shell / files ────────────────────────────────────────────────────────
  handle(IPC.openPath, (path: string) => shell.openPath(path).then(() => undefined))
  handle(IPC.revealInFinder, (path: string) => {
    shell.showItemInFolder(path)
  })
  handle(IPC.readBody, async (runId: string, bodyFile: string): Promise<string> => {
    const dir = store.runDir(runId)
    // Guard against path traversal — bodyFile must resolve inside the run dir.
    const target = normalize(join(dir, bodyFile))
    if (!target.startsWith(normalize(dir))) throw new Error('Invalid body path')
    return readFile(target, 'utf8')
  })
}

async function loadRun(store: Store, runId: string): Promise<LoadedRun> {
  const meta = await store.readRunMeta(runId)
  if (!meta) throw new Error(`Run not found: ${runId}`)
  const [requests, ws, endpoints] = await Promise.all([
    readNdjson<RequestRecord>(join(meta.dir, 'requests.ndjson')),
    readNdjson<WsRecord>(join(meta.dir, 'websockets.ndjson')),
    readEndpoints(meta.dir)
  ])
  return { meta, requests, ws, endpoints }
}

async function readEndpoints(dir: string): Promise<Endpoint[]> {
  try {
    return JSON.parse(await readFile(join(dir, 'endpoints.json'), 'utf8')) as Endpoint[]
  } catch {
    return []
  }
}

async function exportRun(
  store: Store,
  runId: string,
  format: ExportFormat
): Promise<{ path: string }> {
  const meta = await store.readRunMeta(runId)
  if (!meta) throw new Error(`Run not found: ${runId}`)
  if (format === 'requests-ndjson') {
    return { path: join(meta.dir, 'requests.ndjson') }
  }
  const endpoints = await readEndpoints(meta.dir)
  if (format === 'endpoints-json') {
    const path = join(meta.dir, 'export-endpoints.json')
    await writeFile(path, JSON.stringify(endpoints, null, 2), 'utf8')
    return { path }
  }
  const path = join(meta.dir, 'export-endpoints.csv')
  await writeFile(path, toCsv(endpoints), 'utf8')
  return { path }
}
