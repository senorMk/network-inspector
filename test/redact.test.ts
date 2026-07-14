import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Redactor, MASK_TOKEN } from '../src/engine/redact.ts'

test('masks sensitive JSON fields by name', () => {
  const r = new Redactor(true)
  const out = r.redactJson({ username: 'alice', password: 'hunter2secret', nested: { token: 'abc123def' } })
  assert.deepEqual(out, {
    username: 'alice',
    password: MASK_TOKEN,
    nested: { token: MASK_TOKEN }
  })
})

test('masks emails to first-char + domain', () => {
  const r = new Redactor(true)
  assert.equal(r.redactText('contact john.doe@example.com now'), 'contact j****@example.com now')
})

test('masks long digit runs but keeps last two', () => {
  const r = new Redactor(true)
  const out = r.redactText('card 4111111111111111 end')
  assert.match(out, /card •+11 end/)
})

test('propagates a registered secret value everywhere it recurs', () => {
  const r = new Redactor(true)
  // Registered via a sensitive field name...
  r.redactJson({ access_token: 'SEKRET-TOKEN-123456' })
  // ...then scrubbed when it reappears in a URL or free text.
  assert.equal(
    r.redactUrl('https://api.example.com/x?t=SEKRET-TOKEN-123456'),
    'https://api.example.com/x?t=' + encodeURIComponent(MASK_TOKEN)
  )
  assert.equal(r.redactText('echo SEKRET-TOKEN-123456 back'), `echo ${MASK_TOKEN} back`)
})

test('masks Authorization header and propagates the bearer value', () => {
  const r = new Redactor(true)
  const headers = r.redactHeaders({ Authorization: 'Bearer abcdef123456' })
  assert.equal(headers.Authorization, MASK_TOKEN)
  // The token value now scrubs elsewhere.
  assert.equal(r.redactText('leak abcdef123456'), `leak ${MASK_TOKEN}`)
})

test('masks sensitive cookies but keeps attributes', () => {
  const r = new Redactor(true)
  const out = r.redactHeaders({
    'set-cookie': '.ASPXAUTH=SECRETVALUE123; Path=/; HttpOnly; Secure'
  })
  assert.match(out['set-cookie'], /\.ASPXAUTH=•+; Path=\/; HttpOnly; Secure/)
})

test('masks sensitive query params in URLs', () => {
  const r = new Redactor(true)
  const out = r.redactUrl('https://x.com/login?apikey=ABCDEF123456&page=2')
  assert.match(out, /apikey=/)
  assert.ok(!out.includes('ABCDEF123456'))
  assert.match(out, /page=2/)
})

test('disabled redactor is a pass-through', () => {
  const r = new Redactor(false)
  assert.equal(r.redactText('password is hunter2'), 'password is hunter2')
  assert.deepEqual(r.redactJson({ password: 'x' }), { password: 'x' })
})

test('redactBody parses and re-emits JSON', () => {
  const r = new Redactor(true)
  const out = r.redactBody('{"password":"secretpw","ok":true}', 'application/json')
  const parsed = JSON.parse(out)
  assert.equal(parsed.password, MASK_TOKEN)
  assert.equal(parsed.ok, true)
})

test('does not over-redact short values', () => {
  const r = new Redactor(true)
  r.registerSecret('ab') // too short, ignored
  assert.equal(r.redactText('ab cd ab'), 'ab cd ab')
})
