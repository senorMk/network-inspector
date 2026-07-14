import type { WsRecord } from '@shared/types'
import { clear, fmtBytes, h } from '../dom.js'

const MAX_FRAMES = 1000

export interface WsPanel {
  el: HTMLElement
  add(record: WsRecord): void
  load(records: WsRecord[]): void
  reset(): void
}

export function createWsPanel(): WsPanel {
  const sockets = h('div', { class: 'ws-sockets' })
  const frames = h('div', { class: 'ws-frames' })
  const socketEls = new Map<string, HTMLElement>()

  const el = h(
    'section',
    { class: 'panel ws-panel hidden' },
    h('div', { class: 'panel-head' }, h('span', {}, 'WebSockets')),
    sockets,
    frames
  )

  const show = (): void => el.classList.remove('hidden')

  const upsertSocket = (r: WsRecord): void => {
    let s = socketEls.get(r.socketId)
    if (!s) {
      s = h('div', { class: 'ws-socket', title: r.url ?? r.socketId }, r.url ?? r.socketId)
      socketEls.set(r.socketId, s)
      sockets.append(s)
    }
    if (r.type === 'close') s.classList.add('closed')
    if (r.type === 'error') s.classList.add('errored')
  }

  const makeFrame = (r: WsRecord): HTMLElement | null => {
    if (r.type === 'open') {
      return h('div', { class: 'ws-frame ws-open' }, `⇅ open ${r.url ?? ''}`)
    }
    if (r.type === 'close') return h('div', { class: 'ws-frame ws-close' }, '× closed')
    if (r.type === 'error') return h('div', { class: 'ws-frame ws-err' }, `! ${r.errorText ?? 'error'}`)
    const dir = r.type === 'frame-sent' ? '↑' : '↓'
    const cls = r.type === 'frame-sent' ? 'sent' : 'recv'
    const payload = r.opcode === 'binary' ? `[binary ${fmtBytes(r.payloadBytes ?? 0)}]` : r.payload ?? ''
    return h(
      'div',
      { class: `ws-frame ${cls}` },
      h('span', { class: 'ws-dir' }, dir),
      h('span', { class: 'ws-payload', title: payload }, payload.slice(0, 400))
    )
  }

  const add = (r: WsRecord): void => {
    show()
    upsertSocket(r)
    const frame = makeFrame(r)
    if (frame) {
      frames.prepend(frame)
      while (frames.childElementCount > MAX_FRAMES) frames.lastElementChild?.remove()
    }
  }

  const load = (records: WsRecord[]): void => {
    clear(sockets)
    clear(frames)
    socketEls.clear()
    if (records.length === 0) {
      el.classList.add('hidden')
      return
    }
    for (const r of records) {
      upsertSocket(r)
      const frame = makeFrame(r)
      if (frame) frames.prepend(frame)
    }
    show()
  }

  const reset = (): void => {
    clear(sockets)
    clear(frames)
    socketEls.clear()
    el.classList.add('hidden')
  }

  return { el, add, load, reset }
}
