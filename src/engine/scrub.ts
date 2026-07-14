/**
 * Retroactively redact a past run IN PLACE. Reapplies the same redaction rules
 * over requests.ndjson, websockets.ndjson, and every dumped body file. No
 * plaintext original is kept; a `.scrubbed` marker is written when done.
 */

import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RequestRecord, WsRecord } from '@shared/types'
import { readNdjson } from './analyze.js'
import { Redactor } from './redact.js'

export interface ScrubResult {
  requestsRewritten: number
  wsRewritten: number
  bodiesRewritten: number
}

export async function scrubRun(dir: string): Promise<ScrubResult> {
  const redactor = new Redactor(true)

  // Pre-seed the redactor's known-secret set from headers/cookies so that
  // value propagation also scrubs bodies that echo the same tokens.
  const requests = await readNdjson<RequestRecord>(join(dir, 'requests.ndjson'))
  for (const rec of requests) {
    redactor.redactHeaders(rec.requestHeaders)
    redactor.redactHeaders(rec.responseHeaders)
  }

  // Rewrite request records.
  const scrubbedRequests = requests.map((rec) => scrubRequest(rec, redactor))
  await writeFile(
    join(dir, 'requests.ndjson'),
    scrubbedRequests.map((r) => JSON.stringify(r)).join('\n') + (scrubbedRequests.length ? '\n' : ''),
    'utf8'
  )

  // Rewrite websocket records.
  const wsRecords = await readNdjson<WsRecord>(join(dir, 'websockets.ndjson'))
  const scrubbedWs = wsRecords.map((rec) =>
    rec.payload && rec.opcode !== 'binary'
      ? { ...rec, payload: redactor.redactText(rec.payload) }
      : rec
  )
  await writeFile(
    join(dir, 'websockets.ndjson'),
    scrubbedWs.map((r) => JSON.stringify(r)).join('\n') + (scrubbedWs.length ? '\n' : ''),
    'utf8'
  )

  // Rewrite dumped bodies.
  let bodiesRewritten = 0
  const bodiesDir = join(dir, 'bodies')
  let bodyFiles: string[] = []
  try {
    bodyFiles = await readdir(bodiesDir)
  } catch {
    bodyFiles = []
  }
  for (const name of bodyFiles) {
    if (!name.endsWith('.json')) continue
    const path = join(bodiesDir, name)
    try {
      const raw = await readFile(path, 'utf8')
      await writeFile(path, redactor.redactBody(raw, 'application/json'), 'utf8')
      bodiesRewritten += 1
    } catch {
      // skip unreadable file
    }
  }

  await writeFile(join(dir, '.scrubbed'), String(Date.now()), 'utf8')

  return {
    requestsRewritten: scrubbedRequests.length,
    wsRewritten: scrubbedWs.length,
    bodiesRewritten
  }
}

function scrubRequest(rec: RequestRecord, redactor: Redactor): RequestRecord {
  return {
    ...rec,
    url: redactor.redactUrl(rec.url),
    requestHeaders: rec.requestHeaders ? redactor.redactHeaders(rec.requestHeaders) : undefined,
    responseHeaders: rec.responseHeaders ? redactor.redactHeaders(rec.responseHeaders) : undefined,
    postData: rec.postData ? redactor.redactText(rec.postData) : rec.postData
  }
}
