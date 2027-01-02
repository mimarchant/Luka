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
  assert.equal(entries.results[0].reason, 'unconfigured')
  assert.equal((await call('POST', { action: 'dismiss' }, '/api/imports/example-id')).status, 200)
})

test('signed forwarded mail, review, auto mode, duplicates and recovery', async () => {
  const config = { ...env, RESEND_API_KEY: 'local-test', BANK_SENDER: 'alerts@example.org' }
  const secret = config.RESEND_WEBHOOK_SECRET
  const address = config.RESEND_INBOX
  let fetched = 0
  let fail = false
  let mail = {
    from: 'Banco <alerts@example.org>',
    authentication: { dmarc: 'pass' },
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
  config.BANK_IMPORT_MODE = 'verified'
  await deliver('review')
  assert.equal((await list()).length, 1)
  assert.equal((await pending()).length, 0)
  config.BANK_IMPORT_MODE = 'auto'
  await deliver('same-purchase')
  assert.equal((await pending())[0].reason, 'duplicate')
  assert.equal((await decide('same-purchase', 'dismiss')).status, 200)
  mail.text = mail.text.replace('UBER EATS', 'JUMBO')
  fail = true
  assert.equal((await deliver('retry')).status, 503)
  assert.equal((await pending())[0].reason, 'read_failed')
  assert.equal((await decide('retry')).status, 409)
  fail = false
  assert.equal((await deliver('retry')).status, 204)
  const before = fetched
  await deliver('retry')
  assert.equal(fetched, before)
  assert.equal((await list()).length, 2)
  mail.text = mail.text.replace('JUMBO', 'Comercio nuevo')
  await deliver('unknown')
  assert.equal((await pending())[0].reason, 'duplicate') // same day and amount, different label
  assert.equal((await pending())[0].category, null)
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
  assert.equal((await pending())[0].reason, 'sender_changed')
  assert.equal((await pending())[0].merchant, null)
  assert.equal((await decide('wrong-sender')).status, 409)
  const retry = (id) =>
    imports.request(
      origin + '/api/imports/' + id,
      {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry' }),
      },
      config,
    )
  assert.equal((await retry('never-received')).status, 409)
  mail.from = config.BANK_SENDER
  mail.subject = 'Compra con Tarjeta de Crédito'
  mail.text =
    'Se ha realizado una compra por $8.550 con Tarjeta de Crédito ****0000 en JUMBO el 12/04/2025 16:12.'
  assert.equal((await retry('wrong-sender')).status, 200)
  assert.equal((await pending())[0].status, 'review')
  assert.equal((await retry('wrong-sender')).status, 409)
  await decide('wrong-sender', 'dismiss')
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

const googleClient = '123456789-test.apps.googleusercontent.com'
const googleOwner = 'luka-example@gmail.com'
async function googleFixture() {
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  // Even a valid fallback Access identity must not bypass Google.
  const instance = createApp(
    async () => true,
    undefined,
    async () => publicKey,
  )
  const config = {
    DB: env.DB,
    OWNER_EMAIL: googleOwner,
    GOOGLE_CLIENT_ID: googleClient,
    ASSETS: { fetch: async () => new Response('private app') },
  }
  const get = (url, cookie = '') => instance.request(origin + url, { headers: { cookie } }, config)
  const page = await get('/')
  const html = await page.text()
  assert.equal(page.status, 200)
  assert.match(page.headers.get('cache-control'), /no-store/)
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  assert.ok(html.includes(googleClient))
  assert.ok(!html.includes(googleOwner))
  const cookie = page.headers.get('set-cookie').split(';')[0]
  const nonce = html.match(/data-challenge="([^"]+)"/)[1]
  const claims = {
    nonce,
    sub: 'example-subject',
    email: googleOwner,
    email_verified: true,
    iss: 'https://accounts.google.com',
    aud: googleClient,
    exp: Math.floor(Date.now() / 1000) + 120,
  }
  const token = (override = {}, key = privateKey) =>
    new SignJWT({ ...claims, ...override }).setIssuedAt().setProtectedHeader({ alg: 'RS256' }).sign(key)
  const post = (credential, challenge = cookie, from = origin, type = 'application/json') =>
    instance.request(
      origin + '/auth/google',
      {
        method: 'POST',
        headers: { cookie: challenge, origin: from, 'content-type': type },
        body: JSON.stringify({ credential }),
      },
      config,
    )
  return { config, get, post, token, cookie, instance }
}

test('Google sign-in is closed to other accounts, unverified identities and invalid challenges', async () => {
  const { config, get, post, token, cookie } = await googleFixture()
  for (const url of ['/api/movements?month=2026-12', '/api/imports', '/index.html', '/assets/app.js']) {
    assert.equal((await get(url)).status, 401)
  }
  assert.equal((await get('/manifest.webmanifest')).status, 200)
  for (const invalid of [
    { email: 'someone-else@gmail.com' },
    { email_verified: false },
    { email_verified: 'true' },
    { iss: origin },
    { exp: 1 },
    { aud: 'wrong' },
    { azp: 'wrong' },
    { nonce: 'wrong' },
    { sub: '' },
  ])
    assert.equal((await post(await token(invalid))).status, 401)
  const other = await generateKeyPair('RS256')
  assert.equal((await post(await token({}, other.privateKey))).status, 401)
  const credential = await token()
  assert.equal((await post(credential, '')).status, 401)
  assert.equal((await post(credential, cookie, 'https://example.net')).status, 403)
  assert.equal((await post(credential, cookie, origin, 'text/plain')).status, 415)
  assert.equal((await post('x'.repeat(17000))).status, 413)
  config.OWNER_EMAIL = 'owner@example.org'
  assert.equal((await get('/')).status, 401)
  config.OWNER_EMAIL = googleOwner
  config.GOOGLE_CLIENT_ID = ''
  assert.equal((await get('/')).status, 401)
})

test('Google session is private, bound to one owner, one-time and revoked on logout', async () => {
  const { config, get, post, token, instance } = await googleFixture()
  const credential = await token()
  const response = await post(credential)
  assert.equal(response.status, 204)
  const set = response.headers.getSetCookie().find((v) => v.startsWith('__Host-luka-session='))
  for (const policy of ['HttpOnly', 'Path=/', 'Secure', 'SameSite=Lax', 'Max-Age=86400'])
    assert.ok(set.includes(policy))
  const cookie = set.split(';')[0]
  const endpoint = '/api/movements?month=2026-10'
  assert.equal((await get(endpoint, cookie)).status, 200)
  assert.equal(await (await get('/', cookie)).text(), 'private app')
  assert.equal((await get(endpoint, cookie + 'x')).status, 401)
  assert.equal((await post(credential)).status, 401)
  const savedSessions = JSON.stringify(
    (await env.DB.prepare('SELECT * FROM google_sessions').all()).results,
  )
  for (const raw of [cookie.split('=')[1], googleOwner, credential])
    assert.ok(!savedSessions.includes(raw))
  config.OWNER_EMAIL = 'another@gmail.com'
  assert.equal((await get(endpoint, cookie)).status, 401)
  config.OWNER_EMAIL = googleOwner
  const logout = (from) =>
    instance.request(
      origin + '/auth/logout',
      { method: 'POST', headers: { origin: from, cookie } },
      config,
    )
  assert.equal((await logout('https://example.net')).status, 403)
  assert.equal((await get(endpoint, cookie)).status, 200)
  assert.equal((await logout(origin)).status, 303)
  assert.equal((await get(endpoint, cookie)).status, 401)
  assert.equal((await post(credential)).status, 401)
})

test('Google session expiry is checked server-side', async () => {
  const { get, post, token } = await googleFixture()
  const reply = await post(await token())
  const cookie = reply.headers
    .getSetCookie()
    .find((v) => v.startsWith('__Host-luka-session='))
    .split(';')[0]
  await env.DB.prepare('UPDATE google_sessions SET expires_at = 1').run()
  assert.equal((await get('/api/imports', cookie)).status, 401)
})

test('edit, reclassify, move months and delete without changing the source or reopening mail', async () => {
  const url = path + '/resend-review'
  assert.equal((await call('PUT', { ...expense, date: '2025-02-30' }, url)).status, 400)
  assert.equal((await call('PUT', { ...expense, amount: 5.5 }, url)).status, 400)
  for (const category of ['Traspaso', 'Ocio', 'Ingreso']) {
    const res = await call(
      'PUT',
      { ...expense, category, amount: 7000, date: '2024-05-12', method: 'Manual' },
      url,
    )
    const edited = await res.json()
    assert.equal(edited.category, category)
    assert.equal(edited.method, 'Cuenta')
    assert.equal(edited.purchaseTime, '16:12')
    assert.equal(edited.merchant, expense.merchant)
    assert.equal(edited.amount, 7000)
    assert.equal(
      (await (await call('GET', undefined, path + '?month=2024-05')).json())[0].category,
      category,
    )
  }
  assert.equal((await call('DELETE', {}, url, 'https://other.example')).status, 403)
  assert.equal((await call('DELETE', {}, url)).status, 200)
  assert.equal((await call('DELETE', {}, url)).status, 404)
  assert.equal((await call('PUT', expense, url)).status, 404)
  assert.equal(
    await env.DB.prepare("SELECT status FROM inbox WHERE email_id='review'").first('status'),
    'imported',
  )
})

test('CSV is validated before batch write, idempotent across changes and distinguishes identical occurrences', async () => {
  const post = (items) => call('POST', items, '/api/statement')
  const line = { ...expense, date: '2024-01-03', category: 'Traspaso', occurrence: 1 }
  for (const bad of [
    { amount: 0 },
    { occurrence: 0 },
    { date: '2024-02-01' },
    { date: '2099-01-01' },
    { category: 'Ingreso' },
  ])
    assert.equal((await post([line, { ...line, ...bad }])).status, 400)
  assert.equal((await post(Array(41).fill(line))).status, 400)
  const batch = [line, { ...line, occurrence: 2 }, { ...line, amount: 300, category: 'Ocio' }]
  assert.deepEqual(await (await post(batch)).json(), { inserted: 3 })
  assert.deepEqual(await (await post(batch.map((r) => ({ ...r, category: 'Compras' })))).json(), {
    inserted: 0,
  })
  const rows = await (await call('GET', undefined, path + '?month=2024-01')).json()
  assert.equal(rows.length, 3)
  assert.ok(rows.every((r) => r.method === 'Cartola'))
  assert.equal(rows.find((r) => r.amount > 0).category, 'Ocio')
})

test('transfers need a date, advances stay in review, and beneficiary details stay out of D1', async () => {
  const { receive } = await import('../worker/imports.ts')
  const config = {
    ...env,
    RESEND_API_KEY: 'test',
    BANK_SENDER: 'bank@example.org',
    BANK_TRANSFER_SENDER: 'transfers@example.org',
    BANK_IMPORT_MODE: 'auto',
  }
  const sample = { from: config.BANK_SENDER, received_for: [env.RESEND_INBOX], to: [env.OWNER_EMAIL] }
  await receive(config, 'transfer', async (id) => ({
    ...sample,
    id,
    from: config.BANK_TRANSFER_SENDER,
    subject: 'Comprobante de Transferencia a terceros',
    text: 'Has realizado una Transferencia a terceros en forma exitosa con el siguiente detalle: Origen Cuenta 0000 Destino Nombre y Apellido Persona Ficticia Rut 00000000-0 Monto\t$8.200 Mensaje Dato privado',
  }))
  const transfer = await env.DB.prepare("SELECT * FROM inbox WHERE email_id='transfer'").first()
  assert.equal(transfer.status, 'review')
  assert.equal(transfer.date, null)
  assert.equal(transfer.amount, -8200)
  assert.doesNotMatch(JSON.stringify(transfer), /0000|Ficticia|privado/)
  const confirm = (date) =>
    call(
      'POST',
      { action: 'confirm', category: 'Servicios', date, remember: true },
      '/api/imports/transfer',
    )
  assert.equal((await confirm()).status, 409)
  assert.equal((await confirm('2024-02-31')).status, 400)
  assert.equal((await confirm('2024-02-28')).status, 200)
  assert.equal(
    await env.DB.prepare("SELECT date FROM movements WHERE id='resend-transfer'").first('date'),
    '2024-02-28',
  )
  await receive(config, 'advance', async (id) => ({
    ...sample,
    id,
    subject: 'Avance con Tarjeta de Crédito',
    text: 'Se ha realizado un avance por $15.000 con Tarjeta de Crédito ****0000 el 15/03/2024 07:18.',
  }))
  assert.equal(
    await env.DB.prepare(
      "SELECT category FROM inbox WHERE email_id='advance' AND status='review'",
    ).first('category'),
    'Traspaso',
  )
  assert.equal(
    (await call('POST', { action: 'confirm', category: 'Traspaso' }, '/api/imports/advance')).status,
    200,
  )
})

test('manual credit and cash do not block a bank line, but a matching debit does', async () => {
  const row = { ...expense, date: '2023-05-01' }
  const manual = await (await call('POST', { ...row, account: 'Crédito' })).json()
  assert.equal(manual.method, 'Crédito')
  const update = (account) => call('PUT', { ...row, account }, path + '/' + manual.id)
  const upload = async () => (await call('POST', [{ ...row, occurrence: 1 }], '/api/statement')).json()
  assert.equal((await (await update('Manual')).json()).method, 'Manual')
  assert.equal((await upload()).inserted, 0)
  assert.equal((await (await update('Efectivo')).json()).method, 'Efectivo')
  assert.equal((await upload()).inserted, 1)
})

test('only the owner sees delivery state, without mail credentials or addresses', async () => {
  const url = origin + '/api/imports?summary=1'
  assert.equal((await worker.request(url, {}, env)).status, 401)
  const config = {
    ...env,
    RESEND_WEBHOOK_SECRET: 'secret-signing',
    RESEND_API_KEY: 'key-no-leaks',
    RESEND_INBOX: 'test-inbox@example.org',
    BANK_SENDER: 'sender-test@example.org',
  }
  const get = async (overrides = {}) => {
    const res = await app.request(url, {}, { ...config, ...overrides })
    assert.equal(res.status, 200)
    assert.match(res.headers.get('cache-control'), /no-store/)
    const data = await res.json()
    assert.doesNotMatch(JSON.stringify(data), /secret-signing|key-no-leaks|@example.org/)
    assert.ok(Array.isArray(data.items))
    return data.connection
  }
  const delivery = await get()
  assert.equal(delivery.automatic, false)
  assert.equal(delivery.receiving, true)
  assert.equal(delivery.reading, true)
  assert.equal(delivery.transferSender, false)
  assert.equal((await get({ BANK_TRANSFER_SENDER: 'transfer@example.org' })).transferSender, true)
  assert.equal(
    delivery.lastReceived,
    await env.DB.prepare('SELECT MAX(received_at) AS last FROM inbox').first('last'),
  )
  assert.equal((await get({ BANK_SENDER: ' ' })).reading, false)
  assert.equal((await get({ RESEND_API_KEY: undefined })).reading, false)
  assert.equal((await get({ RESEND_INBOX: undefined })).receiving, false)
  assert.equal((await get({ RESEND_WEBHOOK_SECRET: undefined })).receiving, false)
  assert.equal((await get({ BANK_IMPORT_MODE: 'auto' })).automatic, true)
})

test('Resend HTTP failures expose only status and the same email can be retried in review', async (t) => {
  const id = 'reader-test'
  const config = {
    ...env,
    RESEND_API_KEY: ' test-key ',
    RESEND_INBOX: 'reader@example.org',
    BANK_SENDER: 'alerts@example.org',
    BANK_IMPORT_MODE: 'auto',
  }
  const message = {
    id,
    from: config.BANK_SENDER,
    subject: 'Cargo en Cuenta',
    received_for: [config.RESEND_INBOX],
    to: [config.OWNER_EMAIL],
    text: 'Te informamos que se ha realizado una compra por $6.250 con cargo a Cuenta ****0000 en JUMBO el 02/01/2025 10:15.',
  }
  const logs = t.mock.method(console, 'error', () => {})
  const request = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('private failure text', { status: 403 }),
  )
  await env.DB.prepare('INSERT INTO inbox(email_id) VALUES (?)').bind(id).run()
  const retry = () =>
    app.request(
      origin + '/api/imports/' + id,
      {
        method: 'POST',
        headers: { origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry' }),
      },
      config,
    )
  const row = () => env.DB.prepare('SELECT * FROM inbox WHERE email_id=?').bind(id).first()
  const failed = await retry()
  assert.equal(failed.status, 503)
  assert.deepEqual(await failed.json(), { error: 'unavailable' })
  const [url, init] = request.mock.calls[0].arguments
  assert.equal(url, 'https://api.resend.com/emails/receiving/reader-test?html_format=cid')
  const headers = new Headers(init.headers)
  assert.match(headers.get('User-Agent'), /^Luka\/[\d.]+$/)
  assert.equal(headers.get('Authorization'), 'Bearer test-key')
  assert.equal(init.redirect, 'manual')
  assert.equal((await row()).status, 'received')
  assert.equal((await row()).reason, 'read_http_403')
  assert.equal(logs.mock.calls[0].arguments[0].reason, 'read_http_403')
  assert.doesNotMatch(
    JSON.stringify([await row(), logs.mock.calls[0].arguments]),
    /private failure text|test-key/,
  )
  request.mock.mockImplementation(async () => Response.json(message))
  assert.equal((await retry()).status, 200)
  const recovered = await row()
  assert.equal(recovered.status, 'review')
  assert.equal(recovered.amount, -6250)
  assert.equal(recovered.reason, 'confirm')
  assert.equal((await retry()).status, 409)
  assert.equal(request.mock.callCount(), 2)
  assert.equal(
    await env.DB.prepare('SELECT id FROM movements WHERE id=?')
      .bind('resend-' + id)
      .first(),
    null,
  )
})

test('each sender is restricted to its own notices and rejected messages stay retriable', async () => {
  const { receive } = await import('../worker/imports.ts')
  const { samples } = await import('../src/notice.ts')
  const config = {
    ...env,
    RESEND_API_KEY: 'fake',
    BANK_SENDER: 'notices@example.org',
    BANK_TRANSFER_SENDER: 'receipts@example.org',
  }
  async function deliver(id, from, sample, params = config) {
    await receive(params, id, async () => ({
      id,
      from,
      ...sample,
      received_for: [config.RESEND_INBOX],
      to: [config.OWNER_EMAIL],
    }))
    return env.DB.prepare('SELECT * FROM inbox WHERE email_id=?').bind(id).first()
  }
  const [account, credit, , transfer] = samples
  for (const [i, sample] of [account, credit].entries()) {
    const bad = await deliver('pair-' + i, config.BANK_TRANSFER_SENDER, sample)
    assert.equal(bad.reason, 'sender_changed')
    assert.equal(bad.amount, null)
    const ok = await deliver('pair-' + i, 'Bank <NOTICES@example.org>', sample)
    assert.equal(ok.status, 'review')
    assert.equal(ok.method, i ? 'Crédito' : 'Cuenta')
  }
  const missing = await deliver('receipt', config.BANK_SENDER, transfer, {
    ...config,
    BANK_TRANSFER_SENDER: ' ',
  })
  assert.equal(missing.reason, 'transfer_unconfigured')
  assert.equal(missing.merchant, null)
  for (const sender of [config.BANK_SENDER, 'receipts@example.org.invalid', 'Bank <other@example.org>']) {
    const rejected = await deliver('receipt', sender, transfer)
    assert.equal(rejected.reason, 'sender_changed')
    assert.equal(rejected.amount, null)
  }
  const ok = await deliver('receipt', config.BANK_TRANSFER_SENDER, transfer)
  assert.equal(ok.status, 'review')
  assert.equal(ok.method, 'Transferencia')
  assert.equal(ok.date, null)
  assert.equal(ok.amount, -2500)
  const mixed = await deliver('mixed', config.BANK_TRANSFER_SENDER, { ...transfer, text: credit.text })
  assert.equal(mixed.status, 'unsupported')
  assert.equal(mixed.amount, null)
})

test('verified Gmail purchases count immediately, stay unique and learn an edited category', async () => {
  const { receive } = await import('../worker/imports.ts')
  const config = {
    ...env,
    BANK_IMPORT_MODE: 'verified',
    RESEND_API_KEY: 'local',
    BANK_SENDER: 'bank@example.org',
    RESEND_INBOX: 'inbox@example.org',
  }
  const send = (id, price, extra = {}) =>
    receive(config, id, async () => ({
      id,
      from: 'Bank <bank@example.org>',
      authentication: { dmarc: 'pass' },
      received_for: [config.RESEND_INBOX, config.OWNER_EMAIL],
      to: [config.RESEND_INBOX],
      subject: 'Cargo en Cuenta',
      text: `Se ha realizado una compra por $${price} con cargo a Cuenta ****0000 en LOCAL NUEVO el 08/11/2024 12:40.`,
      ...extra,
    }))
  const get = (id) => env.DB.prepare('SELECT * FROM inbox WHERE email_id=?').bind(id).first()
  const rows = async () => (await call('GET', undefined, path + '?month=2024-11')).json()
  await send('new-local', '7.990')
  assert.equal((await get('new-local')).status, 'imported')
  assert.equal((await get('new-local')).merchant, null)
  assert.equal((await rows())[0].category, 'Sin categoría')
  assert.equal((await rows())[0].amount, -7990)
  assert.equal(await send('new-local', '7.990'), false)
  await send('repeat-local', '7.990')
  assert.equal((await get('repeat-local')).reason, 'duplicate')
  assert.equal((await rows()).length, 1)
  const change = await call('PUT', { ...(await rows())[0], category: 'Ocio', remember: true }, path + '/resend-new-local')
  assert.equal(change.status, 200)
  assert.equal((await change.json()).category, 'Ocio')
  await send('next-local', '8.990')
  assert.equal((await rows()).length, 2)
  assert.equal((await rows()).find((r) => r.amount === -8990).category, 'Ocio')
  await send('card', '5.900', {
    subject: 'Compra con Tarjeta de Crédito',
    text: 'Se ha realizado una compra por $5.900 con Tarjeta de Crédito ****0000 en JUMBO el 09/11/2024 15:25.',
  })
  assert.equal((await rows())[0].category, 'Alimentación')
  assert.equal((await rows())[0].method, 'Crédito')
  const unsafe = [
    { authentication: null, headers: { 'Authentication-Results': 'dmarc=pass' } },
    { authentication: { dmarc: 'fail' } },
    { received_for: [config.RESEND_INBOX] },
    { received_for: [config.RESEND_INBOX, 'other@example.org'] },
    { received_for: [config.OWNER_EMAIL, config.RESEND_INBOX, 'other@example.org'] },
    { to: [config.RESEND_INBOX, config.OWNER_EMAIL] },
    { to: ['unknown@example.org'] },
  ]
  for (const [i, extra] of unsafe.entries()) {
    await send('review-only-' + i, '1.500', extra)
    assert.equal((await get('review-only-' + i)).status, 'review')
  }
  assert.equal((await rows()).length, 3)
  assert.equal((await call('POST', { ...expense, amount: 100, category: 'Sin categoría' })).status, 400)
  const info = await app.request(origin + '/api/imports?summary=1', {}, config)
  assert.equal((await info.json()).connection.automatic, true)
})
