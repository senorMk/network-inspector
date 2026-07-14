/**
 * CaptureSession — the reusable, Electron-free capture core.
 *
 * Wraps a launched Chrome context, listens to Playwright request / response /
 * websocket events, redacts on capture, writes NDJSON + response bodies to a
 * run directory, maintains a live de-duplicated endpoint map, and EMITS events
 * (rather than printing) so any consumer — the Electron main process or a
 * headless CLI — can react.
 */

import { EventEmitter } from 'node:events'
import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  Page,
  Request as PwRequest,
  Response as PwResponse,
  WebSocket as PwWebSocket
} from 'playwright'
import type {
  CaptureEventMap,
  CaptureEventName,
  CaptureSettings,
  CaptureStats,
  RequestRecord,
  ResourceType,
  WsRecord
} from '@shared/types'
import { EMPTY_STATS } from '@shared/types'
import { launchBrowser, type LaunchedBrowser } from './browser.js'
import { EndpointTracker } from './endpoints.js'
import { Redactor } from './redact.js'

export interface CaptureSessionOptions {
  runId: string
  dir: string
  url: string
  settings: CaptureSettings
  /** Monotonic clock; injected so callers/tests control timestamps. */
  now?: () => number
}

type Listener<K extends CaptureEventName> = (data: CaptureEventMap[K]) => void

export class CaptureSession {
  readonly runId: string
  readonly dir: string
  private readonly url: string
  private readonly settings: CaptureSettings
  private readonly now: () => number
  private readonly emitter = new EventEmitter()
  private readonly redactor: Redactor
  private readonly endpoints = new EndpointTracker()
  private readonly stats: CaptureStats = { ...EMPTY_STATS }
  private readonly reqIds = new WeakMap<PwRequest, string>()
  private readonly wsIds = new WeakMap<PwWebSocket, string>()

  private launched?: LaunchedBrowser
  private requestsStream?: WriteStream
  private wsStream?: WriteStream
  private bodyCounter = 0
  private reqCounter = 0
  private wsCounter = 0
  private statsTimer?: ReturnType<typeof setInterval>
  private stopped = false

  constructor(opts: CaptureSessionOptions) {
    this.runId = opts.runId
    this.dir = opts.dir
    this.url = opts.url
    this.settings = opts.settings
    this.now = opts.now ?? Date.now
    this.redactor = new Redactor(opts.settings.redact)
  }

  on<K extends CaptureEventName>(name: K, cb: Listener<K>): void {
    this.emitter.on(name, cb as (data: unknown) => void)
  }

  private emit<K extends CaptureEventName>(name: K, data: CaptureEventMap[K]): void {
    this.emitter.emit(name, data)
  }

  getStats(): CaptureStats {
    return { ...this.stats }
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    await mkdir(join(this.dir, 'bodies'), { recursive: true })
    this.requestsStream = createWriteStream(join(this.dir, 'requests.ndjson'), { flags: 'a' })
    this.wsStream = createWriteStream(join(this.dir, 'websockets.ndjson'), { flags: 'a' })

    this.launched = await launchBrowser(this.settings)
    const { context } = this.launched
    context.on('page', (p) => this.wirePage(p))
    const page = await context.newPage()
    this.wirePage(page)

    // Emit a stats snapshot + persist endpoints periodically.
    this.statsTimer = setInterval(() => {
      this.emit('stats', this.getStats())
      void this.persistEndpoints()
    }, 1000)

    this.emit('started', { runId: this.runId, dir: this.dir })

    try {
      await page.goto(this.url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    } catch (err) {
      // Navigation errors are non-fatal — the user may still browse manually.
      this.emit('error', { message: `Initial navigation: ${(err as Error).message}` })
    }
  }

  async stop(): Promise<CaptureStats> {
    if (this.stopped) return this.getStats()
    this.stopped = true
    if (this.statsTimer) clearInterval(this.statsTimer)

    try {
      await this.launched?.browser.close()
    } catch {
      // ignore
    }
    await this.persistEndpoints()
    await this.closeStreams()

    const stats = this.getStats()
    this.emit('stats', stats)
    this.emit('stopped', { runId: this.runId, stats })
    return stats
  }

  // ── Wiring ───────────────────────────────────────────────────────────────

  private wirePage(page: Page): void {
    page.on('request', (r) => this.onRequest(r))
    page.on('response', (r) => this.onResponse(r))
    page.on('requestfailed', (r) => this.onRequestFailed(r))
    page.on('websocket', (ws) => this.onWebSocket(ws))
  }

  private matchesFilters(url: string): boolean {
    const { hostFilter, urlFilter } = this.settings
    if (hostFilter) {
      try {
        if (!new URL(url).host.includes(hostFilter)) return false
      } catch {
        return false
      }
    }
    if (urlFilter && !url.includes(urlFilter)) return false
    return true
  }

  private idFor(req: PwRequest): string {
    let id = this.reqIds.get(req)
    if (!id) {
      id = `req-${++this.reqCounter}`
      this.reqIds.set(req, id)
    }
    return id
  }

  private writeRecord(stream: WriteStream | undefined, record: RequestRecord | WsRecord): void {
    stream?.write(JSON.stringify(record) + '\n')
  }

  // ── Request/response handlers ───────────────────────────────────────────

  private onRequest(req: PwRequest): void {
    if (this.stopped) return
    const url = req.url()
    if (!this.matchesFilters(url)) return
    const record: RequestRecord = {
      kind: 'request',
      id: this.idFor(req),
      ts: this.now(),
      method: req.method(),
      url: this.redactor.redactUrl(url),
      resourceType: req.resourceType() as ResourceType,
      requestHeaders: this.redactor.redactHeaders(req.headers()),
      postData: this.redactPostData(req)
    }
    this.stats.requests += 1
    this.writeRecord(this.requestsStream, record)
    this.emit('request', record)
  }

  private redactPostData(req: PwRequest): string | null {
    const data = req.postData()
    if (data == null) return null
    const ct = req.headers()['content-type']
    return this.redactor.redactBody(data, ct)
  }

  private async onResponse(res: PwResponse): Promise<void> {
    if (this.stopped) return
    const req = res.request()
    const url = req.url()
    if (!this.matchesFilters(url)) return

    const resourceType = req.resourceType() as ResourceType
    const status = res.status()
    const ts = this.now()
    const headers = res.headers()
    const mimeType = headers['content-type']

    let bodyFile: string | undefined
    let bodyBytes: number | undefined
    if (this.settings.saveBodies && this.isDumpableBody(mimeType)) {
      const dumped = await this.dumpBody(res, mimeType)
      if (dumped) {
        bodyFile = dumped.file
        bodyBytes = dumped.bytes
        this.stats.bytes += dumped.bytes
      }
    }

    const record: RequestRecord = {
      kind: 'response',
      id: this.idFor(req),
      ts,
      method: req.method(),
      url: this.redactor.redactUrl(url),
      resourceType,
      status,
      statusText: res.statusText(),
      responseHeaders: this.redactor.redactHeaders(headers),
      mimeType,
      bodyFile,
      bodyBytes,
      fromCache: res.fromServiceWorker() ? false : undefined
    }
    this.stats.responses += 1
    this.writeRecord(this.requestsStream, record)
    this.emit('response', record)

    const { endpoint, isNew } = this.endpoints.track({
      method: req.method(),
      url,
      resourceType,
      status,
      ts
    })
    this.stats.endpoints = this.endpoints.size
    this.emit(isNew ? 'endpoint-new' : 'endpoint-update', endpoint)
  }

  private onRequestFailed(req: PwRequest): void {
    if (this.stopped) return
    const url = req.url()
    if (!this.matchesFilters(url)) return
    const record: RequestRecord = {
      kind: 'failure',
      id: this.idFor(req),
      ts: this.now(),
      method: req.method(),
      url: this.redactor.redactUrl(url),
      resourceType: req.resourceType() as ResourceType,
      errorText: req.failure()?.errorText ?? 'failed'
    }
    this.stats.failures += 1
    this.writeRecord(this.requestsStream, record)
    this.emit('failure', record)
  }

  private isDumpableBody(mimeType?: string): boolean {
    if (!mimeType) return false
    return /json|javascript|text\/|xml|graphql/i.test(mimeType)
  }

  private async dumpBody(
    res: PwResponse,
    mimeType?: string
  ): Promise<{ file: string; bytes: number } | null> {
    try {
      const buf = await res.body()
      if (buf.length === 0 || buf.length > this.settings.maxBodyBytes) return null
      const raw = buf.toString('utf8')
      const redacted = this.redactor.redactBody(raw, mimeType)
      const name = `resp-${String(++this.bodyCounter).padStart(4, '0')}.json`
      const rel = join('bodies', name)
      await writeFile(join(this.dir, rel), redacted, 'utf8')
      return { file: rel, bytes: Buffer.byteLength(redacted) }
    } catch {
      return null
    }
  }

  // ── WebSocket handlers ──────────────────────────────────────────────────

  private wsIdFor(ws: PwWebSocket): string {
    let id = this.wsIds.get(ws)
    if (!id) {
      id = `ws-${++this.wsCounter}`
      this.wsIds.set(ws, id)
    }
    return id
  }

  private onWebSocket(ws: PwWebSocket): void {
    if (this.stopped) return
    const socketId = this.wsIdFor(ws)
    const url = ws.url()
    if (!this.matchesFilters(url)) return

    this.emitWs({ kind: 'ws', socketId, type: 'open', ts: this.now(), url })

    ws.on('framesent', (f) =>
      this.emitWs(this.frameRecord(socketId, 'frame-sent', f.payload))
    )
    ws.on('framereceived', (f) =>
      this.emitWs(this.frameRecord(socketId, 'frame-received', f.payload))
    )
    ws.on('socketerror', (err) =>
      this.emitWs({ kind: 'ws', socketId, type: 'error', ts: this.now(), errorText: String(err) })
    )
    ws.on('close', () => this.emitWs({ kind: 'ws', socketId, type: 'close', ts: this.now() }))
  }

  private frameRecord(
    socketId: string,
    type: 'frame-sent' | 'frame-received',
    payload: string | Buffer
  ): WsRecord {
    const isBuffer = Buffer.isBuffer(payload)
    const text = isBuffer ? payload.toString('base64') : this.redactor.redactText(payload)
    return {
      kind: 'ws',
      socketId,
      type,
      ts: this.now(),
      payload: text,
      payloadBytes: Buffer.byteLength(isBuffer ? (payload as Buffer) : text),
      opcode: isBuffer ? 'binary' : 'text'
    }
  }

  private emitWs(record: WsRecord): void {
    if (record.type === 'frame-sent' || record.type === 'frame-received') {
      this.stats.wsFrames += 1
    }
    this.writeRecord(this.wsStream, record)
    this.emit('ws-frame', record)
  }

  // ── Persistence ───────────────────────────────────────────────────────────

  private async persistEndpoints(): Promise<void> {
    try {
      await writeFile(
        join(this.dir, 'endpoints.json'),
        JSON.stringify(this.endpoints.all(), null, 2),
        'utf8'
      )
    } catch {
      // best-effort
    }
  }

  private closeStreams(): Promise<void> {
    return new Promise((resolve) => {
      let pending = 0
      const done = () => {
        pending -= 1
        if (pending <= 0) resolve()
      }
      for (const s of [this.requestsStream, this.wsStream]) {
        if (s) {
          pending += 1
          s.end(done)
        }
      }
      if (pending === 0) resolve()
    })
  }
}
