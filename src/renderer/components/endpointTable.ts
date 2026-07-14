import type { Endpoint } from '@shared/types'
import { clear, h } from '../dom.js'
import { store } from '../state.js'

export interface EndpointTable {
  el: HTMLElement
  upsert(endpoint: Endpoint, isNew: boolean): void
  load(endpoints: Endpoint[]): void
  reset(): void
}

export function createEndpointTable(): EndpointTable {
  const tbody = h('tbody', {})
  const rows = new Map<string, HTMLElement>()

  const hostFilterInput = h('input', {
    class: 'filter-input',
    type: 'text',
    placeholder: 'Host filter…',
    onInput: () => {
      store.set({ endpointHostFilter: hostFilterInput.value.toLowerCase() })
      applyFilter()
    }
  }) as HTMLInputElement

  const statusClass = (status: number): string => {
    if (status >= 500) return 'st-5xx'
    if (status >= 400) return 'st-4xx'
    if (status >= 300) return 'st-3xx'
    if (status >= 200) return 'st-2xx'
    return ''
  }

  const table = h(
    'table',
    { class: 'endpoint-table' },
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', {}, 'Method'),
        h('th', {}, 'Status'),
        h('th', {}, 'Type'),
        h('th', {}, '#'),
        h('th', {}, 'Endpoint')
      )
    ),
    tbody
  )

  const el = h(
    'section',
    { class: 'panel endpoint-panel' },
    h('div', { class: 'panel-head' }, h('span', {}, 'Endpoint map'), hostFilterInput),
    h('div', { class: 'table-scroll' }, table)
  )

  const matchesFilter = (e: Endpoint): boolean => {
    const f = store.state.endpointHostFilter
    return !f || e.host.toLowerCase().includes(f) || e.normalizedPath.toLowerCase().includes(f)
  }

  const fillRow = (row: HTMLElement, e: Endpoint, isNew: boolean): void => {
    const statuses = e.statuses.length > 1 ? ` (${e.statuses.join('/')})` : ''
    row.replaceChildren(
      h('td', { class: 'e-method' }, e.method),
      h('td', { class: `e-status ${statusClass(e.status)}` }, String(e.status) + statuses),
      h('td', { class: 'e-type' }, e.resourceType),
      h('td', { class: 'e-count' }, String(e.count)),
      h(
        'td',
        { class: 'e-endpoint', title: e.sampleUrl },
        isNew ? h('span', { class: 'badge-new' }, '✦ NEW') : null,
        `${e.host}${e.normalizedPath}`
      )
    )
    row.style.display = matchesFilter(e) ? '' : 'none'
  }

  const upsert = (e: Endpoint, isNew: boolean): void => {
    let row = rows.get(e.key)
    if (!row) {
      row = h('tr', { class: 'endpoint-row' })
      rows.set(e.key, row)
      tbody.prepend(row)
    }
    fillRow(row, e, isNew)
    if (isNew) {
      row.classList.add('flash-new')
      setTimeout(() => row?.classList.remove('flash-new'), 1500)
    }
  }

  const applyFilter = (): void => {
    for (const child of Array.from(tbody.children) as HTMLElement[]) {
      const host = child.dataset.host ?? ''
      const path = child.dataset.path ?? ''
      const f = store.state.endpointHostFilter
      child.style.display = !f || host.includes(f) || path.includes(f) ? '' : 'none'
    }
  }

  const load = (endpoints: Endpoint[]): void => {
    clear(tbody)
    rows.clear()
    const sorted = [...endpoints].sort((a, b) =>
      a.host === b.host ? a.normalizedPath.localeCompare(b.normalizedPath) : a.host.localeCompare(b.host)
    )
    for (const e of sorted) {
      const row = h('tr', { class: 'endpoint-row' })
      row.dataset.host = e.host.toLowerCase()
      row.dataset.path = e.normalizedPath.toLowerCase()
      fillRow(row, e, false)
      rows.set(e.key, row)
      tbody.append(row)
    }
  }

  const reset = (): void => {
    clear(tbody)
    rows.clear()
    hostFilterInput.value = ''
    store.set({ endpointHostFilter: '' })
  }

  // Keep dataset attrs in sync for live upserts too.
  const wrappedUpsert = (e: Endpoint, isNew: boolean): void => {
    upsert(e, isNew)
    const row = rows.get(e.key)
    if (row) {
      row.dataset.host = e.host.toLowerCase()
      row.dataset.path = e.normalizedPath.toLowerCase()
    }
  }

  return { el, upsert: wrappedUpsert, load, reset }
}
