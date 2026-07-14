import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EndpointTracker, normalizePath, toCsv } from '../src/engine/endpoints.ts'

test('normalizePath collapses numeric ids', () => {
  assert.equal(normalizePath('/users/123/orders/456'), '/users/:id/orders/:id')
})

test('normalizePath collapses uuids and hashes', () => {
  assert.equal(
    normalizePath('/items/550e8400-e29b-41d4-a716-446655440000'),
    '/items/:uuid'
  )
  assert.equal(normalizePath('/blob/deadbeefdeadbeefdeadbeef'), '/blob/:hash')
})

test('normalizePath keeps normal segments', () => {
  assert.equal(normalizePath('/api/v2/products'), '/api/v2/products')
})

test('tracker de-duplicates concrete urls into one endpoint', () => {
  const t = new EndpointTracker()
  const a = t.track({ method: 'GET', url: 'https://x.com/users/1', resourceType: 'xhr', status: 200, ts: 1 })
  const b = t.track({ method: 'GET', url: 'https://x.com/users/2', resourceType: 'xhr', status: 200, ts: 2 })
  assert.equal(a.isNew, true)
  assert.equal(b.isNew, false)
  assert.equal(t.size, 1)
  assert.equal(b.endpoint.count, 2)
  assert.equal(b.endpoint.normalizedPath, '/users/:id')
})

test('tracker separates by method and tracks multiple statuses', () => {
  const t = new EndpointTracker()
  t.track({ method: 'GET', url: 'https://x.com/a', resourceType: 'xhr', status: 200, ts: 1 })
  t.track({ method: 'POST', url: 'https://x.com/a', resourceType: 'xhr', status: 201, ts: 2 })
  const again = t.track({ method: 'GET', url: 'https://x.com/a', resourceType: 'xhr', status: 500, ts: 3 })
  assert.equal(t.size, 2)
  assert.deepEqual(again.endpoint.statuses.sort(), [200, 500])
})

test('fromEndpoints rebuilds a tracker', () => {
  const t = new EndpointTracker()
  t.track({ method: 'GET', url: 'https://x.com/a', resourceType: 'xhr', status: 200, ts: 1 })
  const rebuilt = EndpointTracker.fromEndpoints(t.all())
  const r = rebuilt.track({ method: 'GET', url: 'https://x.com/a', resourceType: 'xhr', status: 200, ts: 2 })
  assert.equal(r.isNew, false)
  assert.equal(r.endpoint.count, 2)
})

test('toCsv emits a header and rows', () => {
  const t = new EndpointTracker()
  t.track({ method: 'GET', url: 'https://x.com/a', resourceType: 'xhr', status: 200, ts: 1 })
  const csv = toCsv(t.all())
  const lines = csv.split('\n')
  assert.match(lines[0], /^method,host,path/)
  assert.equal(lines.length, 2)
})
