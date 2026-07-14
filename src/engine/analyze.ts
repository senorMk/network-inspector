/**
 * Re-map a past run: read requests.ndjson, rebuild the endpoint map from the
 * response records, and rewrite endpoints.json. Pure re-derivation — does not
 * mutate the raw records.
 */

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Endpoint, RequestRecord, WsRecord } from '@shared/types'
import { EndpointTracker } from './endpoints.js'

export async function readNdjson<T>(path: string): Promise<T[]> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return []
  }
  const out: T[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      out.push(JSON.parse(trimmed) as T)
    } catch {
      // skip malformed line
    }
  }
  return out
}

export interface AnalyzeResult {
  endpoints: Endpoint[]
  requests: RequestRecord[]
  ws: WsRecord[]
}

export async function analyzeRun(dir: string): Promise<AnalyzeResult> {
  const requests = await readNdjson<RequestRecord>(join(dir, 'requests.ndjson'))
  const ws = await readNdjson<WsRecord>(join(dir, 'websockets.ndjson'))

  const tracker = new EndpointTracker()
  for (const rec of requests) {
    if (rec.kind !== 'response') continue
    tracker.track({
      method: rec.method,
      url: rec.url,
      resourceType: rec.resourceType,
      status: rec.status ?? 0,
      ts: rec.ts
    })
  }
  const endpoints = tracker.all()
  await writeFile(join(dir, 'endpoints.json'), JSON.stringify(endpoints, null, 2), 'utf8')
  return { endpoints, requests, ws }
}
