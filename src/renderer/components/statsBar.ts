import { fmtBytes, fmtDuration, h } from '../dom.js'
import { store } from '../state.js'

export function createStatsBar(): { el: HTMLElement; setRunDir(path: string): void } {
  const mk = (label: string): HTMLElement => h('span', { class: 'stat' }, h('b', {}, '0'), ` ${label}`)
  const reqs = mk('req')
  const eps = mk('endpoints')
  const ws = mk('ws frames')
  const bytes = h('span', { class: 'stat' }, h('b', {}, '0 B'), ' bodies')
  const timer = h('span', { class: 'stat timer' }, '00:00')
  const dir = h('span', { class: 'stat run-dir', title: '' }, '')

  const set = (span: HTMLElement, value: string): void => {
    const b = span.querySelector('b')
    if (b) b.textContent = value
  }

  const el = h('footer', { class: 'statsbar' }, reqs, eps, ws, bytes, timer, dir)

  const render = (): void => {
    const s = store.state
    set(reqs, String(s.stats.requests))
    set(eps, String(s.stats.endpoints))
    set(ws, String(s.stats.wsFrames))
    set(bytes, fmtBytes(s.stats.bytes))
    el.classList.toggle('live', s.mode === 'capturing')
  }

  // Elapsed timer ticks once a second while capturing.
  setInterval(() => {
    const s = store.state
    if (s.mode === 'capturing' && s.startedAt) {
      timer.textContent = fmtDuration(Date.now() - s.startedAt)
    }
  }, 500)

  store.subscribe(render)
  render()

  return {
    el,
    setRunDir(path: string) {
      dir.textContent = path ? `↳ ${path}` : ''
      dir.title = path
    }
  }
}
