import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Miniflare } from 'miniflare'
import { Webhook } from 'standardwebhooks'
import { generateKeyPair, SignJWT } from 'jose'
import worker, { createApp } from '../worker/index.ts'
import { authorized } from '../worker/auth.ts'

const mf = new Miniflare({
  workers: [
    {
      config: {
        name: 'test',
        compatibilityDate: '2026-11-01',
        manifest: {
          mainModule: 'app.mjs',
          modules: {
            'app.mjs': { type: 'esm', contents: 'export default {fetch(){return new Response()}}' },
          },
        },
        env: { DB: { type: 'd1', id: 'DB' } },
        exports: {},
      },
    },
  ],
})
const env = { OWNER_EMAIL: 'owner@example.org', ACCESS_TEAM: 'luka-test', ACCESS_AUD: 'test-audience' }
const origin = 'https://luka.example.org'
const app = createApp(async () => true)
const expense = { date: '2026-12-25', merchant: 'Feria', amount: -8990, category: 'Alimentación' }
const path = '/api/movements'
function call(method, body, endpoint = path, from = origin) {
  return app.request(
    origin + endpoint,
    {
      method,
      headers: { origin: from, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    env,
  )
}
before(async () => {
  env.DB = await mf.getD1Database('DB')
  const sql = readFileSync('migrations/0001_ledger.sql', 'utf8').replace(/--.*$/gm, '')
  for (const s of sql.split(';')) if (s.trim()) await env.DB.prepare(s).run()
})
after(() => mf.dispose())

test('assets and API fail closed without a signed identity', async () => {
  for (const url of ['/', '/api/movements', '/manifest.webmanifest']) {
    const res = await worker.request(
      origin + url,
      { headers: { 'Cf-Access-Authenticated-User-Email': env.OWNER_EMAIL } },
      env,
    )
    assert.equal(res.status, 401)
    assert.match(res.headers.get('cache-control'), /no-store/)
  }
})
test('Access requires a valid issuer, audience, expiration and owner', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const claims = {
    email: env.OWNER_EMAIL,
    iss: 'https://luka-test.cloudflareaccess.com',
    aud: env.ACCESS_AUD,
    exp: Math.floor(Date.now() / 1000) + 120,
    sub: 'test',
  }
  for (const override of [
    {},
    { email: 'other@example.org' },
    { exp: 1 },
    { aud: 'another' },
    { iss: 'https://other.example.org' },
  ]) {
    const token = await new SignJWT({ ...claims, ...override })
      .setProtectedHeader({ alg: 'RS256' })
      .sign(privateKey)
    assert.equal(
      await authorized(env, token, () => async () => publicKey),
      !Object.keys(override).length,
    )
  }
})
test('validates origin, month, dates, integer CLP and categories', async () => {
  assert.equal((await call('POST', expense, path, 'https://elsewhere.example')).status, 403)
  for (const bad of [
    { category: 'Ingreso' },
    { category: 'invalid' },
    { amount: 0 },
    { amount: 0.5 },
    { date: '2026-02-29' },
    { merchant: ' ' },
  ])
    assert.equal((await call('POST', { ...expense, ...bad })).status, 400)
  assert.equal((await call('GET', undefined, path + '?month=2026-13')).status, 400)
})
test('D1 persists monthly movements and only recategorizes expenses', async () => {
  const created = await call('POST', expense)
  assert.equal(created.status, 201)
  const row = await created.json()
  const income = await (await call('POST', { ...expense, amount: 1000000, category: 'Ingreso' })).json()
  assert.equal((await call('PATCH', { category: 'Ocio' }, path + '/' + income.id)).status, 404)
  assert.equal((await call('PATCH', { category: 'Ocio' }, path + '/' + row.id)).status, 200)
  const list = async (month) => (await call('GET', undefined, path + '?month=' + month)).json()
  assert.deepEqual(await list('2026-11'), [])
  const rows = await list('2026-12')
  assert.equal(rows.length, 2)
  assert.equal(rows.find((item) => item.id === row.id).category, 'Ocio')
})
test('Resend rejects unsigned requests and stores only a unique ID for the configured recipient', async () => {
  const secret = 'whsec_' + btoa(crypto.randomUUID())
  const address = 'inbox@example.org'
  const hook = new Webhook(secret)
  const send = (to, sign = true) => {
    const now = new Date()
    const body = JSON.stringify({
      type: 'email.received',
      data: { email_id: 'example-id', to: [to], subject: 'private' },
    })
    const headers = {
      'svix-id': 'sample',
      'svix-timestamp': String(Math.floor(now.getTime() / 1000)),
      'svix-signature': sign ? hook.sign('sample', now, body) : '',
    }
    return worker.request(origin + '/hooks/resend', { method: 'POST', body, headers }, env)
  }
  assert.equal((await send(address)).status, 503)
  env.RESEND_INBOX = address
  env.RESEND_WEBHOOK_SECRET = secret
  assert.equal((await send(address, false)).status, 401)
  assert.equal((await send('other@example.org')).status, 204)
  assert.equal(await env.DB.prepare('select count(*) as n from inbox').first('n'), 0)
  for (let i = 0; i < 2; i++) assert.equal((await send(address)).status, 204)
  const entries = await env.DB.prepare('select * from inbox').all()
  assert.equal(entries.results.length, 1)
  assert.equal(entries.results[0].email_id, 'example-id')
  assert.ok(entries.results[0].received_at > 0)
})
