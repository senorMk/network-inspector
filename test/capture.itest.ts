import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CaptureSession } from '../src/engine/capture.ts'
import { DEFAULT_SETTINGS } from '../src/shared/types.ts'

test('CaptureSession records a real navigation end-to-end', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ni-run-'))
  const session = new CaptureSession({
    runId: 'test-run',
    dir,
    url: 'https://example.com/',
    settings: { ...DEFAULT_SETTINGS, headless: true }
  })
  let endpointSeen = false
  session.on('endpoint-new', () => (endpointSeen = true))

  await session.start()
  // Give the page a moment to settle sub-resource requests.
  await new Promise((r) => setTimeout(r, 2500))
  const stats = await session.stop()

  assert.ok(stats.requests >= 1, `expected >=1 request, got ${stats.requests}`)
  assert.ok(stats.responses >= 1, `expected >=1 response, got ${stats.responses}`)
  assert.ok(endpointSeen, 'expected at least one endpoint-new event')
  assert.ok(existsSync(join(dir, 'requests.ndjson')), 'requests.ndjson written')
  assert.ok(existsSync(join(dir, 'endpoints.json')), 'endpoints.json written')

  const lines = readFileSync(join(dir, 'requests.ndjson'), 'utf8').trim().split('\n')
  assert.ok(lines.length >= 1)
  const rec = JSON.parse(lines[0])
  assert.ok(rec.url.startsWith('https://example.com'))
  const eps = JSON.parse(readFileSync(join(dir, 'endpoints.json'), 'utf8'))
  assert.ok(Array.isArray(eps) && eps.length >= 1)
  console.log(`captured ${stats.requests} req / ${stats.responses} resp / ${eps.length} endpoints; bodies: ${existsSync(join(dir,'bodies')) ? readdirSync(join(dir,'bodies')).length : 0}`)
})
