/**
 * Endpoint tracking: de-duplicate concrete request URLs into a normalized
 * endpoint map. Path segments that look like ids (numeric, uuid, hash, long
 * token) are collapsed to placeholders so `/users/123` and `/users/456` map to
 * a single `/users/:id` endpoint.
 */

import type { Endpoint, ResourceType } from '@shared/types'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX_RE = /^[0-9a-f]{16,}$/i
const NUM_RE = /^\d+$/
const LONG_TOKEN_RE = /^[A-Za-z0-9._~-]{24,}$/

function normalizeSegment(seg: string): string {
  if (seg === '') return seg
  if (NUM_RE.test(seg)) return ':id'
  if (UUID_RE.test(seg)) return ':uuid'
  if (HEX_RE.test(seg)) return ':hash'
  // Mixed digit/letter segments with a digit run are usually ids.
  if (/\d/.test(seg) && /[A-Za-z]/.test(seg) && seg.length >= 8) return ':id'
  if (LONG_TOKEN_RE.test(seg)) return ':token'
  return seg
}

export function normalizePath(pathname: string): string {
  const segs = pathname.split('/')
  return segs.map(normalizeSegment).join('/') || '/'
}

export interface EndpointInput {
  method: string
  url: string
  resourceType: ResourceType
  status: number
  ts: number
}

export interface TrackResult {
  endpoint: Endpoint
  isNew: boolean
}

export class EndpointTracker {
  private readonly map = new Map<string, Endpoint>()

  track(input: EndpointInput): TrackResult {
    let host = ''
    let normalizedPath = input.url
    try {
      const u = new URL(input.url)
      host = u.host
      normalizedPath = normalizePath(u.pathname)
    } catch {
      // Non-absolute URL — keep as-is.
      normalizedPath = normalizePath(input.url)
    }
    const key = `${input.method.toUpperCase()} ${host}${normalizedPath}`
    const existing = this.map.get(key)
    if (existing) {
      existing.count += 1
      existing.lastSeen = input.ts
      existing.status = input.status
      if (!existing.statuses.includes(input.status)) existing.statuses.push(input.status)
      return { endpoint: existing, isNew: false }
    }
    const endpoint: Endpoint = {
      key,
      method: input.method.toUpperCase(),
      host,
      normalizedPath,
      resourceType: input.resourceType,
      status: input.status,
      statuses: [input.status],
      count: 1,
      firstSeen: input.ts,
      lastSeen: input.ts,
      sampleUrl: input.url
    }
    this.map.set(key, endpoint)
    return { endpoint, isNew: true }
  }

  get size(): number {
    return this.map.size
  }

  all(): Endpoint[] {
    return [...this.map.values()]
  }

  /** Rebuild the tracker from a previously-persisted list. */
  static fromEndpoints(endpoints: Endpoint[]): EndpointTracker {
    const t = new EndpointTracker()
    for (const e of endpoints) t.map.set(e.key, { ...e, statuses: [...e.statuses] })
    return t
  }
}

/** Render the endpoint map as an aligned text table (CLI / export use). */
export function renderTable(endpoints: Endpoint[]): string {
  if (endpoints.length === 0) return '(no endpoints)'
  const rows = [...endpoints].sort((a, b) =>
    a.host === b.host
      ? a.normalizedPath.localeCompare(b.normalizedPath)
      : a.host.localeCompare(b.host)
  )
  const cols = rows.map((e) => ({
    method: e.method,
    status: String(e.status),
    type: e.resourceType,
    count: String(e.count),
    endpoint: `${e.host}${e.normalizedPath}`
  }))
  const w = {
    method: Math.max(6, ...cols.map((c) => c.method.length)),
    status: Math.max(6, ...cols.map((c) => c.status.length)),
    type: Math.max(4, ...cols.map((c) => c.type.length)),
    count: Math.max(1, ...cols.map((c) => c.count.length))
  }
  const pad = (s: string, n: number) => s.padEnd(n)
  return cols
    .map(
      (c) =>
        `${pad(c.method, w.method)}  ${pad(c.status, w.status)}  ${pad(c.type, w.type)}  ${pad(
          c.count,
          w.count
        )}  ${c.endpoint}`
    )
    .join('\n')
}

/** Render the endpoint map as CSV. */
export function toCsv(endpoints: Endpoint[]): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`
  const header = ['method', 'host', 'path', 'type', 'status', 'statuses', 'count', 'sampleUrl']
  const lines = [header.join(',')]
  for (const e of endpoints) {
    lines.push(
      [
        e.method,
        e.host,
        e.normalizedPath,
        e.resourceType,
        String(e.status),
        e.statuses.join(' '),
        String(e.count),
        e.sampleUrl
      ]
        .map(esc)
        .join(',')
    )
  }
  return lines.join('\n')
}
