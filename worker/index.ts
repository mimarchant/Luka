import { configured, login, signIn, signedIn, signOut } from './google.ts'
import type { JWTVerifyGetKey } from 'jose'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { and, desc, eq, lt, gte, inArray, sql, getTableColumns } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Webhook } from 'standardwebhooks'
import { validDate, today } from '../src/dates.ts'
import { authorized, type AccessConfig } from './auth.ts'
import { inbox, movements, merchantCategories } from './schema.ts'

import { importLines, present, category, entry } from './entries.ts'
import { fetchMessage, ReadFailure } from './resend.ts'
import { automaticMode, processPending, receive, resolveImport, deliveredTo, type ImportConfig } from './imports.ts'

export interface Bindings extends AccessConfig, ImportConfig {
  GOOGLE_CLIENT_ID?: string
  DB: D1Database
  ASSETS: Fetcher
  RESEND_WEBHOOK_SECRET?: string
  RESEND_INBOX?: string
}

function manualMethod(body: unknown) {
  const account = (body as { account?: unknown })?.account
  return account === 'Crédito' || account === 'Efectivo' || account === 'Manual' ? account : undefined
}
function validMonth(value: string) {
  return /^20\d\d-(0[1-9]|1[012])$/.test(value)
}
export function createApp(check = authorized, read = fetchMessage, googleKeys?: JWTVerifyGetKey) {
  const app = new Hono<{ Bindings: Bindings }>()
  app.onError((error, c) => {
    // Only fixed codes and route templates. Driver errors may include bound data.
    const cause =
      error instanceof ReadFailure
        ? 'resend_read'
        : error.message.startsWith('D1_')
          ? 'database'
          : error instanceof TypeError
            ? 'type_error'
            : 'unexpected'
    console.error({
      event: 'luka_unavailable',
      ...(error instanceof ReadFailure ? { reason: error.reason } : {}),
      route:
        ['movements', 'statement', 'imports', 'resend', 'auth'].find((name) =>
          c.req.path.includes('/' + name),
        ) ?? 'other',
      method: c.req.method,
      cause,
    })
    return c.json({ error: 'unavailable' }, 503, { 'Cache-Control': 'no-store' })
  })
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('X-Frame-Options', 'DENY')
    await next()
  })

  app.post('/hooks/resend', bodyLimit({ maxSize: 65536 }), async (c) => {
    const { RESEND_WEBHOOK_SECRET: secret, RESEND_INBOX: address } = c.env
    if (!secret || !address) {
      console.error({ event: 'luka_unavailable', cause: 'webhook_config' })
      return c.body(null, 503)
    }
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
  app.post('/api/statement', bodyLimit({ maxSize: 32768 }), async (c) => {
    const inserted = await importLines(c.env.DB, await c.req.json().catch(() => null))
    return inserted === null ? c.body(null, 400) : c.json({ inserted })
  })
  app.use('/api/*', bodyLimit({ maxSize: 4096 }))
  app.get('/api/imports', async (c) => {
    const items = await drizzle(c.env.DB)
      .select({
        ...getTableColumns(inbox),
        reason: sql<string | null>`CASE WHEN ${inbox.status}='review' AND EXISTS(
          SELECT 1 FROM movements m WHERE m.date=inbox.date AND m.amount=inbox.amount
        ) THEN 'duplicate' ELSE ${inbox.reason} END`,
      })
      .from(inbox)
      .where(inArray(inbox.status, ['received', 'review', 'unsupported']))
      .orderBy(desc(inbox.receivedAt))
      .limit(50)
    if (c.req.query('summary') !== '1') return c.json(items)
    const { RESEND_WEBHOOK_SECRET, RESEND_INBOX, RESEND_API_KEY, BANK_SENDER, BANK_IMPORT_MODE } = c.env
    // Configuration flags do not prove delivery. Include the last event even after dismissal.
    const lastReceived = await c.env.DB.prepare('SELECT MAX(received_at) AS last FROM inbox').first<
      number | null
    >('last')
    return c.json({
      items,
      connection: {
        receiving: !!(RESEND_WEBHOOK_SECRET?.trim() && RESEND_INBOX?.trim()),
        reading: !!(RESEND_API_KEY?.trim() && BANK_SENDER?.trim()),
        transferSender: !!c.env.BANK_TRANSFER_SENDER?.trim(),
        automatic: automaticMode(BANK_IMPORT_MODE),
        lastReceived,
      },
    })
  })
  app.post('/api/imports/:id', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => null)
    if (body?.action === 'retry') {
      const id = c.req.param('id')
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return c.body(null, 400)
      const changed = await processPending({ ...c.env, BANK_IMPORT_MODE: 'review' }, id, read)
      return changed ? c.json({ ok: true }) : c.body(null, 409)
    }
    if (
      !body ||
      !(
        body.action === 'dismiss' ||
        (body.action === 'confirm' && (body.category === 'Traspaso' || category(body.category)))
      )
    )
      return c.body(null, 400)
    if (body.date != null && (!validDate(body.date) || body.date > today())) return c.body(null, 400)
    const changed = await resolveImport(
      c.env.DB,
      c.req.param('id'),
      body.action === 'dismiss' ? null : (body.category as string),
      body.remember === true,
      body.date as string | undefined,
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
    return c.json(rows.map(present))
  })
  app.post('/api/movements', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    const data = entry(body)
    if (!data) return c.body(null, 400)
    const [row] = await drizzle(c.env.DB)
      .insert(movements)
      .values({ ...data, id: crypto.randomUUID(), method: manualMethod(body) ?? 'Manual' })
      .returning()
    return c.json(present(row), 201)
  })
  app.put('/api/movements/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    const data = entry(body)
    if (!data) return c.body(null, 400)
    const id = c.req.param('id')
    const method = id.startsWith('resend-') || id.startsWith('csv-') ? undefined : manualMethod(body)
    const db = drizzle(c.env.DB)
    const update = db
      .update(movements)
      .set({ ...data, method })
      .where(eq(movements.id, id))
      .returning()
    const remember =
      (body as { remember?: unknown }).remember === true &&
      id.startsWith('resend-') &&
      data.amount < 0 &&
      category(data.category) &&
      data.category !== 'Sin categoría'
    // Learn only from an explicit edit to a bank purchase. Use the original
    // merchant in the rule even if the user edits its display name.
    const [row] = remember
      ? (await db.batch([
          db.insert(merchantCategories)
            .select(sql`SELECT merchant, ${data.category} FROM movements WHERE id=${id}
              AND method IN ('Cuenta', 'Crédito', 'Débito') AND merchant != 'Avance en efectivo'`)
            .onConflictDoUpdate({ target: merchantCategories.merchant, set: { category: data.category } }),
          update,
        ]))[1]
      : await update
    return row ? c.json(present(row)) : c.body(null, 404)
  })
  app.delete('/api/movements/:id', async (c) => {
    const [row] = await drizzle(c.env.DB)
      .delete(movements)
      .where(eq(movements.id, c.req.param('id')))
      .returning({ id: movements.id })
    return row ? c.json({ ok: true }) : c.body(null, 404)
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
    return c.json(present(row))
  })
  app.all('/api/*', (c) => c.notFound())
  app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw))
  return app
}
export default createApp()
