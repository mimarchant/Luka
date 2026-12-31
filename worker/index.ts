import { configured, login, signIn, signedIn, signOut } from './google.ts'
import type { JWTVerifyGetKey } from 'jose'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { and, desc, eq, lt, gte, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Webhook } from 'standardwebhooks'
import { categories, type Category } from '../src/ledger.ts'
import { authorized, type AccessConfig } from './auth.ts'
import { inbox, movements } from './schema.ts'

import { receive, resolveImport, deliveredTo, fetchMessage, type ImportConfig } from './imports.ts'

export interface Bindings extends AccessConfig, ImportConfig {
  GOOGLE_CLIENT_ID?: string
  DB: D1Database
  ASSETS: Fetcher
  RESEND_WEBHOOK_SECRET?: string
  RESEND_INBOX?: string
}

function validMonth(value: string) {
  return /^20\d\d-(0[1-9]|1[012])$/.test(value)
}
function category(value: unknown): value is Category {
  return typeof value === 'string' && Object.hasOwn(categories, value)
}
function validDate(date: unknown): date is string {
  if (
    typeof date !== 'string' ||
    date.length !== 10 ||
    !validMonth(date.slice(0, 7)) ||
    !/-\d\d$/.test(date)
  )
    return false
  const instant = new Date(date)
  return Number.isFinite(instant.valueOf()) && instant.toISOString().slice(0, 10) === date
}

export function createApp(check = authorized, read = fetchMessage, googleKeys?: JWTVerifyGetKey) {
  const app = new Hono<{ Bindings: Bindings }>()
  app.onError((_, c) => c.json({ error: 'unavailable' }, 503, { 'Cache-Control': 'no-store' }))
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('X-Frame-Options', 'DENY')
    await next()
  })

  app.post('/hooks/resend', bodyLimit({ maxSize: 65536 }), async (c) => {
    const { RESEND_WEBHOOK_SECRET: secret, RESEND_INBOX: address } = c.env
    if (!secret || !address) return c.body(null, 503)
    let event
    try {
      event = new Webhook(secret).verify(await c.req.text(), {
        'webhook-id': c.req.header('svix-id') ?? '',
        'webhook-signature': c.req.header('svix-signature') ?? '',
        'webhook-timestamp': c.req.header('svix-timestamp') ?? '',
      }) as { type?: string; data?: { email_id?: string; to?: string[]; received_for?: string[] } }
    } catch {
      return c.body(null, 401)
    }
    if (event?.type !== 'email.received') return c.body(null, 204)
    const data = event.data
    if (!data || !deliveredTo(data, address)) return c.body(null, 204)
    if (typeof data.email_id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(data.email_id))
      return c.body(null, 400)
    await receive(c.env, data.email_id, read)
    return c.body(null, 204)
  })

  // Do not combine providers or fall back to another one on an invalid configuration.
  app.post(
    '/auth/google',
    bodyLimit({ maxSize: 16384, onError: (c) => c.body(null, 413) }),
    async (c) => {
      if (!configured(c.env)) return c.body(null, 401)
      if (c.req.header('origin') !== new URL(c.req.url).origin) return c.body(null, 403)
      if (c.req.header('content-type')?.split(';')[0] !== 'application/json') return c.body(null, 415)
      return signIn(c, googleKeys)
    },
  )
  app.post('/auth/logout', async (c) => {
    if (c.req.header('origin') !== new URL(c.req.url).origin) return c.body(null, 403)
    if (c.env.GOOGLE_CLIENT_ID === undefined) return c.redirect('/cdn-cgi/access/logout', 303)
    if (!configured(c.env)) return c.body(null, 401)
    return signOut(c)
  })
  const icons = new Set([
    '/luka.svg',
    '/manifest.webmanifest',
    '/apple-touch-icon.png',
    '/icon-192.png',
    '/icon-512.png',
  ])
  app.use('*', async (c, next) => {
    if (c.env.GOOGLE_CLIENT_ID !== undefined) {
      if (!configured(c.env)) return c.body(null, 401)
      if (c.req.method === 'GET' && icons.has(c.req.path)) return c.env.ASSETS.fetch(c.req.raw)
      if (!(await signedIn(c))) {
        if (c.req.method === 'GET' && c.req.path === '/') return login(c)
        return c.body(null, 401)
      }
    } else if (!(await check(c.env, c.req.header('Cf-Access-Jwt-Assertion')))) return c.body(null, 401)
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      if (c.req.header('origin') !== new URL(c.req.url).origin) return c.body(null, 403)
      if (c.req.header('content-type')?.split(';')[0] !== 'application/json') return c.body(null, 415)
    }
    await next()
  })
  app.use('/api/*', bodyLimit({ maxSize: 4096 }))
  app.get('/api/imports', async (c) => {
    const items = await drizzle(c.env.DB)
      .select()
      .from(inbox)
      .where(inArray(inbox.status, ['review', 'unsupported']))
      .orderBy(desc(inbox.receivedAt))
      .limit(50)
    return c.json(items)
  })
  app.post('/api/imports/:id', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => null)
    if (!body || !(body.action === 'dismiss' || (body.action === 'confirm' && category(body.category))))
      return c.body(null, 400)
    const changed = await resolveImport(
      c.env.DB,
      c.req.param('id'),
      body.action === 'dismiss' ? null : (body.category as Category),
      body.remember === true,
    )
    if (!changed) return c.body(null, 409)
    return c.json({ ok: true })
  })
  app.get('/api/movements', async (c) => {
    const month = c.req.query('month') ?? ''
    if (!validMonth(month)) return c.body(null, 400)
    const rows = await drizzle(c.env.DB)
      .select()
      .from(movements)
      .where(and(gte(movements.date, month + '-01'), lt(movements.date, month + '-32')))
      .orderBy(desc(movements.date), desc(movements.purchaseTime), desc(movements.id))
    return c.json(rows)
  })
  app.post('/api/movements', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => null)
    if (
      !body ||
      !validDate(body.date) ||
      typeof body.merchant !== 'string' ||
      !body.merchant.trim() ||
      body.merchant.length > 80 ||
      typeof body.amount !== 'number' ||
      !Number.isSafeInteger(body.amount) ||
      body.amount === 0 ||
      Math.abs(body.amount) > 999999999 ||
      (body.amount > 0 ? body.category !== 'Ingreso' : !category(body.category))
    )
      return c.body(null, 400)
    const row = {
      id: crypto.randomUUID(),
      date: body.date,
      merchant: body.merchant.trim(),
      method: 'Manual',
      amount: body.amount,
      category: body.category as Category | 'Ingreso',
    }
    await drizzle(c.env.DB).insert(movements).values(row)
    return c.json(row, 201)
  })
  app.patch('/api/movements/:id', async (c) => {
    const change = await c.req.json<Record<string, unknown>>().catch(() => null)
    if (!category(change?.category)) return c.body(null, 400)
    const [row] = await drizzle(c.env.DB)
      .update(movements)
      .set({ category: change.category })
      .where(and(eq(movements.id, c.req.param('id')), lt(movements.amount, 0)))
      .returning()
    if (!row) return c.body(null, 404)
    return c.json(row)
  })
  app.all('/api/*', (c) => c.notFound())
  app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw))
  return app
}
export default createApp()
