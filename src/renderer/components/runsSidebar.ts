import type { RunMeta } from '@shared/types'
import { clear, fmtTime, h } from '../dom.js'
import { store } from '../state.js'

export interface RunsSidebarHandlers {
  onOpenRun(runId: string): void
  onAnalyze(runId: string): void
  onScrub(runId: string): void
  onExport(runId: string): void
  onReveal(dir: string): void
  onDelete(runId: string): void
}

export function createRunsSidebar(handlers: RunsSidebarHandlers): { el: HTMLElement } {
  const list = h('div', { class: 'runs-list' })
  const el = h(
    'aside',
    { class: 'runs-sidebar' },
    h('div', { class: 'sidebar-head' }, 'Runs'),
    list
  )

  const runRow = (run: RunMeta): HTMLElement => {
    const active = store.state.viewingRunId === run.id || store.state.activeRunId === run.id
    const title = h(
      'div',
      { class: 'run-title' },
      h('span', { class: 'run-time' }, fmtTime(run.startedAt)),
      run.scrubbed ? h('span', { class: 'run-badge' }, 'scrubbed') : null,
      !run.endedAt && store.state.activeRunId === run.id
        ? h('span', { class: 'run-badge live' }, 'live')
        : null
    )
    const sub = h(
      'div',
      { class: 'run-sub' },
      `${run.stats.endpoints} endpoints · ${run.stats.responses} resp${
        run.stats.wsFrames ? ` · ${run.stats.wsFrames} ws` : ''
      }`
    )
    const actions = h(
      'div',
      { class: 'run-actions' },
      h('button', { class: 'mini', title: 'Analyze', onClick: (e: Event) => stop(e, () => handlers.onAnalyze(run.id)) }, 'Analyze'),
      h('button', { class: 'mini', title: 'Scrub secrets', onClick: (e: Event) => stop(e, () => handlers.onScrub(run.id)) }, 'Scrub'),
      h('button', { class: 'mini', title: 'Export', onClick: (e: Event) => stop(e, () => handlers.onExport(run.id)) }, 'Export'),
      h('button', { class: 'mini', title: 'Reveal in Finder', onClick: (e: Event) => stop(e, () => handlers.onReveal(run.dir)) }, 'Reveal'),
      h('button', { class: 'mini danger', title: 'Delete run', onClick: (e: Event) => stop(e, () => handlers.onDelete(run.id)) }, '🗑')
    )
    const row = h(
      'div',
      { class: `run-row ${active ? 'active' : ''}`, onClick: () => handlers.onOpenRun(run.id) },
      title,
      sub,
      actions
    )
    return row
  }

  const stop = (e: Event, fn: () => void): void => {
    e.stopPropagation()
    fn()
  }

  const render = (): void => {
    clear(list)
    const runs = store.state.runs
    if (runs.length === 0) {
      list.append(h('div', { class: 'empty' }, 'No runs yet. Enter a URL and click Start.'))
      return
    }
    for (const run of runs) list.append(runRow(run))
  }

  store.subscribe(render)
  render()
  return { el }
}
