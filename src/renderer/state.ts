/**
 * Renderer app state: a tiny observable store. Components subscribe to change
 * notifications and re-render the parts they own.
 */

import type {
  CaptureSettings,
  CaptureStats,
  Project,
  RunMeta
} from '@shared/types'
import { DEFAULT_SETTINGS, EMPTY_STATS } from '@shared/types'

export type Mode = 'idle' | 'capturing' | 'viewing'

export interface AppState {
  projects: Project[]
  currentProjectSlug: string
  settings: CaptureSettings
  mode: Mode
  /** Active capture runId (mode === 'capturing'). */
  activeRunId: string | null
  /** Read-only run being viewed (mode === 'viewing'). */
  viewingRunId: string | null
  runs: RunMeta[]
  stats: CaptureStats
  startedAt: number | null
  hasWebsockets: boolean
  feedFilter: string
  endpointHostFilter: string
}

type Listener = () => void

class Store {
  state: AppState = {
    projects: [],
    currentProjectSlug: 'default',
    settings: { ...DEFAULT_SETTINGS },
    mode: 'idle',
    activeRunId: null,
    viewingRunId: null,
    runs: [],
    stats: { ...EMPTY_STATS },
    startedAt: null,
    hasWebsockets: false,
    feedFilter: '',
    endpointHostFilter: ''
  }

  private listeners = new Set<Listener>()

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  set(patch: Partial<AppState>): void {
    Object.assign(this.state, patch)
    this.emit()
  }

  emit(): void {
    for (const fn of this.listeners) fn()
  }

  get currentProject(): Project | undefined {
    return this.state.projects.find((p) => p.slug === this.state.currentProjectSlug)
  }
}

export const store = new Store()
