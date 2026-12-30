import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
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
  for (const file of readdirSync('migrations')
    .filter((name) => name.endsWith('.sql'))
    .sort()) {
    const sql = readFileSync('migrations/' + file, 'utf8').replace(/--.*$/gm, '')
    for (const s of sql.split(';')) if (s.trim()) await env.DB.prepare(s).run()
  }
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

test('signed forwarded mail, review, auto mode, duplicates and recovery', async () => {
  const config = { ...env, RESEND_API_KEY: 'local-test', BANK_SENDER: 'alerts@example.org' }
  const secret = config.RESEND_WEBHOOK_SECRET
  const address = config.RESEND_INBOX
  let fetched = 0
  let fail = false
  let mail = {
    from: 'Banco <alerts@example.org>',
    subject: 'Cargo en Cuenta',
    received_for: [address],
    to: [env.OWNER_EMAIL],
    text: 'Se ha realizado una compra por $12.990 con cargo a Cuenta ****0000 en UBER EATS el 12/04/2025 16:12.',
  }
  const imports = createApp(
    async () => true,
    async (id) => {
      fetched++
      if (fail) throw new Error('temporary')
      return { ...mail, id }
    },
  )
  async function deliver(id) {
    const now = new Date()
    const body = JSON.stringify({
      type: 'email.received',
      data: { email_id: id, received_for: [address], to: [env.OWNER_EMAIL] },
    })
    const headers = {
      'svix-id': 'msg',
      'svix-timestamp': String(Math.floor(now.getTime() / 1000)),
      'svix-signature': new Webhook(secret).sign('msg', now, body),
    }
    return imports.request(origin + '/hooks/resend', { method: 'POST', headers, body }, config)
  }
  const pending = async () => (await call('GET', undefined, '/api/imports')).json()
  const decide = (id, action = 'confirm', category = 'Ocio') =>
    call('POST', { action, category }, '/api/imports/' + id)
  const list = async () => (await call('GET', undefined, path + '?month=2025-04')).json()
  assert.equal((await worker.request(origin + '/api/imports', {}, env)).status, 401)
  assert.equal((await deliver('review')).status, 204)
  assert.equal((await list()).length, 0)
  assert.equal((await pending())[0].category, 'Alimentación')
  assert.equal((await decide('review', 'confirm', 'Ingreso')).status, 400)
  assert.equal((await decide('review')).status, 200)
  assert.equal((await decide('review')).status, 409)
  assert.equal((await list())[0].amount, -12990)
  assert.equal((await list())[0].category, 'Ocio')
  config.BANK_IMPORT_MODE = 'auto'
  await deliver('same-purchase')
  assert.equal((await pending())[0].reason, 'duplicate')
  assert.equal((await decide('same-purchase', 'dismiss')).status, 200)
  mail.text = mail.text.replace('UBER EATS', 'JUMBO')
  fail = true
  assert.equal((await deliver('retry')).status, 503)
  fail = false
  assert.equal((await deliver('retry')).status, 204)
  const before = fetched
  await deliver('retry')
  assert.equal(fetched, before)
  assert.equal((await list()).length, 2)
  mail.text = mail.text.replace('JUMBO', 'Comercio nuevo')
  await deliver('unknown')
  assert.equal((await pending())[0].reason, 'unknown')
  assert.equal(
    (
      await call(
        'POST',
        { action: 'confirm', category: 'Hogar', remember: true },
        '/api/imports/unknown',
      )
    ).status,
    200,
  )
  mail.text = mail.text.replace('12.990', '21.090')
  await deliver('remembered')
  const remembered = (await list()).find((row) => row.amount === -21090)
  assert.equal(remembered.category, 'Hogar')
  assert.equal(remembered.purchaseTime, '16:12')
  mail.text = 'Compra rechazada'
  await deliver('unsupported')
  assert.equal((await pending())[0].status, 'unsupported')
  assert.equal((await decide('unsupported')).status, 409)
  await decide('unsupported', 'dismiss')
  mail.from = 'alerts@example.org <another@example.org>'
  await deliver('wrong-sender')
  assert.deepEqual(await pending(), [])
  assert.equal((await list()).length, 4)
})

test('auto mode requires a forwarded envelope and retains no raw email', async () => {
  const { receive, deliveredTo } = await import('../worker/imports.ts')
  const params = {
    ...env,
    RESEND_API_KEY: 'test',
    BANK_IMPORT_MODE: 'auto',
    BANK_SENDER: 'bank@example.org',
  }
  assert.equal(
    deliveredTo(
      { received_for: ['someone@example.org'], to: [params.RESEND_INBOX] },
      params.RESEND_INBOX,
    ),
    false,
  )
  const sample = {
    subject: 'Cargo en Cuenta',
    to: [env.RESEND_INBOX],
    from: params.BANK_SENDER,
    text: 'Persona de prueba: Se ha realizado una compra por $12.100 con cargo a Cuenta ****0000 en LIDER el 17/02/2025 09:34.',
  }
  await receive(params, 'direct', async (id) => ({ ...sample, id }))
  const result = await env.DB.prepare("SELECT * FROM inbox WHERE email_id='direct'").first()
  assert.equal(result.status, 'review')
  assert.doesNotMatch(JSON.stringify(result), /Persona de prueba|\*\*\*\*0000/)
  assert.equal(result.merchant, 'LIDER')
})
