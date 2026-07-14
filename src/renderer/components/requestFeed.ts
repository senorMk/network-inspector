import type { RequestRecord } from '@shared/types'
import { clear, fmtBytes, h, shortUrl } from '../dom.js'
import { store } from '../state.js'

const MAX_ROWS = 2000

export interface RequestFeed {
  el: HTMLElement
  add(record: RequestRecord): void
  load(records: RequestRecord[]): void
  reset(): void
}

export function createRequestFeed(onOpenBody: (bodyFile: string) => void): RequestFeed {
  const list = h('div', { class: 'feed-list' })
  const filterInput = h('input', {
    class: 'filter-input',
    type: 'text',
    placeholder: 'Filter feed…',
    onInput: () => {
      store.set({ feedFilter: filterInput.value.toLowerCase() })
      applyFilter()
    }
  }) as HTMLInputElement

  const el = h(
    'section',
    { class: 'panel feed-panel' },
    h('div', { class: 'panel-head' }, h('span', {}, 'Request feed'), filterInput),
    list
  )

  const statusClass = (status?: number): string => {
    if (status == null) return ''
    if (status >= 500) return 'st-5xx'
    if (status >= 400) return 'st-4xx'
    if (status >= 300) return 'st-3xx'
    if (status >= 200) return 'st-2xx'
    return ''
  }

  const rowText = (r: RequestRecord): string =>
    `${r.method} ${r.status ?? ''} ${r.resourceType} ${r.url}`.toLowerCase()

  const makeRow = (r: RequestRecord): HTMLElement => {
    const parts: (Node | string | false)[] = [
      h('span', { class: 'r-method' }, r.method),
      h(
        'span',
        { class: `r-status ${statusClass(r.status)}` },
        r.kind === 'failure' ? '✕' : String(r.status ?? '…')
      ),
      h('span', { class: 'r-type' }, r.resourceType),
      h('span', { class: 'r-url', title: r.url }, shortUrl(r.url))
    ]
    if (r.bodyBytes != null) parts.push(h('span', { class: 'r-size' }, fmtBytes(r.bodyBytes)))
    if (r.bodyFile) {
      const bf = r.bodyFile
      parts.push(
        h('a', { class: 'r-body', title: 'Open dumped body', onClick: () => onOpenBody(bf) }, '⇣body')
      )
    }
    if (r.errorText) parts.push(h('span', { class: 'r-error', title: r.errorText }, r.errorText))
    const row = h('div', { class: `feed-row ${r.kind}` }, ...parts)
    row.dataset.text = rowText(r)
    return row
  }

  const matchesFilter = (text: string): boolean => {
    const f = store.state.feedFilter
    return !f || text.includes(f)
  }

  const applyFilter = (): void => {
    for (const child of Array.from(list.children) as HTMLElement[]) {
      child.style.display = matchesFilter(child.dataset.text ?? '') ? '' : 'none'
    }
  }

  const add = (record: RequestRecord): void => {
    // Skip request records once we have a response for the same id (reduce noise).
    const row = makeRow(record)
    if (!matchesFilter(row.dataset.text ?? '')) row.style.display = 'none'
    list.prepend(row)
    while (list.childElementCount > MAX_ROWS) list.lastElementChild?.remove()
  }

  const load = (records: RequestRecord[]): void => {
    clear(list)
    // Show responses + failures primarily; most recent first.
    const rows = records.filter((r) => r.kind !== 'request').slice(-MAX_ROWS)
    for (const r of rows) list.prepend(makeRow(r))
    applyFilter()
  }

  const reset = (): void => {
    clear(list)
    filterInput.value = ''
    store.set({ feedFilter: '' })
  }

  return { el, add, load, reset }
}
