/**
 * Renderer entry point: constructs the components, wires them to the typed
 * `window.inspector` API, and routes live capture events to the right panels.
 */

import './styles.css'
import type {
  CaptureEventEnvelope,
  ExportFormat,
  LoadedRun
} from '@shared/types'
import { EMPTY_STATS } from '@shared/types'
import { h } from './dom.js'
import { store } from './state.js'
import { createTopBar } from './components/topbar.js'
import { createRequestFeed } from './components/requestFeed.js'
import { createEndpointTable } from './components/endpointTable.js'
import { createWsPanel } from './components/wsPanel.js'
import { createRunsSidebar } from './components/runsSidebar.js'
import { createStatsBar } from './components/statsBar.js'
import { createSettingsPanel } from './components/settingsPanel.js'
import { createAboutDialog } from './components/aboutDialog.js'

const api = window.inspector

// ── Components ──────────────────────────────────────────────────────────────

const feed = createRequestFeed((bodyFile) => void openBody(bodyFile))
const endpoints = createEndpointTable()
const ws = createWsPanel()
const stats = createStatsBar()

const about = createAboutDialog(() => api.getAppInfo())
api.onMenuAbout(() => about.open())

const settings = createSettingsPanel({
  onSave: async (s) => {
    store.set({ settings: s })
    await api.updateProjectSettings(store.state.currentProjectSlug, s)
  }
})

const runs = createRunsSidebar({
  onOpenRun: (runId) => void openRun(runId),
  onAnalyze: (runId) => void analyze(runId),
  onScrub: (runId) => void scrub(runId),
  onExport: (runId) => void exportRun(runId),
  onReveal: (dir) => void api.revealInFinder(dir),
  onDelete: (runId) => void deleteRun(runId)
})

const topbar = createTopBar({
  onStart: (url) => void start(url),
  onStop: () => void stop(),
  onProjectChange: (slug) => void selectProject(slug),
  onNewProject: () => void newProject(),
  onOpenSettings: () => settings.open()
})

// ── Layout ──────────────────────────────────────────────────────────────────

const center = h(
  'div',
  { class: 'center-col' },
  h('div', { class: 'split' }, feed.el, endpoints.el),
  ws.el
)

const banner = h('div', { class: 'view-banner hidden' })

const app = h(
  'div',
  { class: 'app' },
  topbar.el,
  banner,
  h('div', { class: 'body' }, runs.el, center),
  stats.el,
  settings.el,
  about.el
)

document.body.append(app)

// ── Live capture events ─────────────────────────────────────────────────────

api.onCaptureEvent((evt: CaptureEventEnvelope) => {
  if (evt.runId !== store.state.activeRunId) return
  switch (evt.name) {
    case 'response':
    case 'failure':
      feed.add(evt.data)
      break
    case 'endpoint-new':
      endpoints.upsert(evt.data, true)
      break
    case 'endpoint-update':
      endpoints.upsert(evt.data, false)
      break
    case 'ws-frame':
      ws.add(evt.data)
      if (!store.state.hasWebsockets) store.set({ hasWebsockets: true })
      break
    case 'stats':
      store.set({ stats: evt.data })
      break
    case 'error':
      flash(evt.data.message, true)
      break
    case 'stopped':
      store.set({ mode: 'idle', stats: evt.data.stats })
      void refreshRuns()
      break
  }
})

// ── Actions ─────────────────────────────────────────────────────────────────

async function start(url: string): Promise<void> {
  if (!url) {
    flash('Enter a URL first.', true)
    return
  }
  const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`
  resetPanels()
  const res = await api.startCapture({
    url: normalized,
    projectSlug: store.state.currentProjectSlug,
    settings: store.state.settings
  })
  store.set({
    mode: 'capturing',
    activeRunId: res.runId,
    viewingRunId: null,
    startedAt: Date.now(),
    stats: { ...EMPTY_STATS }
  })
  stats.setRunDir(res.dir)
  setBanner(null)
  await refreshRuns()
}

async function stop(): Promise<void> {
  const runId = store.state.activeRunId
  if (!runId) return
  await api.stopCapture(runId)
  store.set({ mode: 'idle' })
  await refreshRuns()
}

async function selectProject(slug: string): Promise<void> {
  const project = store.state.projects.find((p) => p.slug === slug)
  store.set({
    currentProjectSlug: slug,
    settings: project ? { ...project.settings } : store.state.settings
  })
  await refreshRuns()
}

async function newProject(): Promise<void> {
  const name = prompt('Project name (e.g. "iShop"):')
  if (!name) return
  const baseUrl = prompt('Base URL (optional):') ?? ''
  const project = await api.createProject({ name, baseUrl })
  await refreshProjects()
  store.set({ currentProjectSlug: project.slug, settings: { ...project.settings } })
  await refreshRuns()
}

async function openRun(runId: string): Promise<void> {
  const loaded = await api.loadRun(runId)
  showLoadedRun(loaded)
  store.set({ mode: 'viewing', viewingRunId: runId, activeRunId: null })
}

function showLoadedRun(loaded: LoadedRun): void {
  resetPanels()
  feed.load(loaded.requests)
  endpoints.load(loaded.endpoints)
  ws.load(loaded.ws)
  store.set({ stats: loaded.meta.stats, hasWebsockets: loaded.ws.length > 0 })
  stats.setRunDir(loaded.meta.dir)
  setBanner(
    `Viewing run from ${new Date(loaded.meta.startedAt).toLocaleString()}${
      loaded.meta.scrubbed ? ' · scrubbed' : ''
    } (read-only)`
  )
}

async function analyze(runId: string): Promise<void> {
  const loaded = await api.analyzeRun(runId)
  showLoadedRun(loaded)
  store.set({ mode: 'viewing', viewingRunId: runId, activeRunId: null })
  flash('Re-analyzed run.')
}

async function scrub(runId: string): Promise<void> {
  if (!confirm('Re-redact this run in place? Original bodies are overwritten.')) return
  await api.scrubRun(runId)
  await refreshRuns()
  if (store.state.viewingRunId === runId) await openRun(runId)
  flash('Run scrubbed.')
}

async function exportRun(runId: string): Promise<void> {
  const format = pickExportFormat()
  if (!format) return
  const { path } = await api.exportRun(runId, format)
  await api.revealInFinder(path)
  flash(`Exported → ${path}`)
}

function pickExportFormat(): ExportFormat | null {
  const choice = prompt('Export format: 1) endpoints JSON  2) endpoints CSV  3) requests NDJSON', '1')
  if (choice === '1') return 'endpoints-json'
  if (choice === '2') return 'endpoints-csv'
  if (choice === '3') return 'requests-ndjson'
  return null
}

async function deleteRun(runId: string): Promise<void> {
  if (!confirm('Delete this run and all its captured data?')) return
  await api.deleteRun(runId)
  if (store.state.viewingRunId === runId) {
    resetPanels()
    store.set({ mode: 'idle', viewingRunId: null })
    setBanner(null)
  }
  await refreshRuns()
}

async function openBody(bodyFile: string): Promise<void> {
  const runId = store.state.activeRunId ?? store.state.viewingRunId
  if (!runId) return
  try {
    const content = await api.readBody(runId, bodyFile)
    openBodyViewer(bodyFile, content)
  } catch {
    flash('Could not open body.', true)
  }
}

// ── Body viewer (lightweight overlay) ────────────────────────────────────────

function openBodyViewer(title: string, content: string): void {
  const pre = h('pre', { class: 'body-view' }, content)
  const overlay = h(
    'div',
    { class: 'modal-overlay', onClick: (e: Event) => {
      if (e.target === overlay) overlay.remove()
    } },
    h(
      'div',
      { class: 'modal body-modal' },
      h('div', { class: 'modal-head' }, title,
        h('button', { class: 'btn btn-ghost', onClick: () => overlay.remove() }, '✕')),
      pre
    )
  )
  document.body.append(overlay)
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function resetPanels(): void {
  feed.reset()
  endpoints.reset()
  ws.reset()
  store.set({ hasWebsockets: false })
}

function setBanner(text: string | null): void {
  banner.textContent = text ?? ''
  banner.classList.toggle('hidden', !text)
}

let flashTimer: ReturnType<typeof setTimeout> | undefined
function flash(message: string, isError = false): void {
  const toast = document.getElementById('toast') ?? (() => {
    const t = h('div', { id: 'toast', class: 'toast hidden' })
    document.body.append(t)
    return t
  })()
  toast.textContent = message
  toast.classList.toggle('error', isError)
  toast.classList.remove('hidden')
  if (flashTimer) clearTimeout(flashTimer)
  flashTimer = setTimeout(() => toast.classList.add('hidden'), 3500)
}

async function refreshProjects(): Promise<void> {
  const projects = await api.listProjects()
  store.set({ projects })
}

async function refreshRuns(): Promise<void> {
  const runs = await api.listRuns(store.state.currentProjectSlug)
  store.set({ runs })
}

// ── Boot ────────────────────────────────────────────────────────────────────

async function boot(): Promise<void> {
  await refreshProjects()
  const first = store.state.projects[0]
  if (first) store.set({ currentProjectSlug: first.slug, settings: { ...first.settings } })
  await refreshRuns()
}

void boot()
