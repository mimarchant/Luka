import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { inbox } from './schema.ts'
import { parsePurchase, plainText } from './purchase.ts'

export interface ImportConfig {
  DB: D1Database
  RESEND_API_KEY?: string
  RESEND_INBOX?: string
  BANK_SENDER?: string
  BANK_IMPORT_MODE?: string
  OWNER_EMAIL: string
}

interface Received {
  id: string
  from: string
  subject: string
  received_for?: string[]
  to?: string[]
  text?: string | null
  html?: string | null
}

export function deliveredTo(mail: Pick<Received, 'received_for' | 'to'>, address: string) {
  const recipients = mail.received_for ?? mail.to
  return (
    Array.isArray(recipients) &&
    recipients.some(
      (value) => typeof value === 'string' && value.toLowerCase() === address.toLowerCase(),
    )
  )
}

function senderMatches(from: string, expected: string) {
  if (typeof from !== 'string') return false
  const address = /^[^<>@,]*<([^<>]+)>$/.exec(from.trim())?.[1] ?? from.trim()
  return address.toLowerCase() === expected.toLowerCase()
}

export async function fetchMessage(id: string, apiKey: string) {
  const response = await fetch('https://api.resend.com/emails/receiving/' + id + '?html_format=cid', {
    headers: { Authorization: 'Bearer ' + apiKey },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new Error('Resend unavailable')
  return (await response.json()) as Received
}

// Both actions are conditional on the same pending state in a D1 transaction.
export async function resolveImport(
  db: D1Database,
  id: string,
  choice: string | null,
  remember = false,
) {
  const state = choice === null ? 'dismissed' : 'imported'
  const commands = []
  if (choice !== null) {
    if (remember)
      commands.push(
        db
          .prepare(
            `INSERT INTO merchant_categories (merchant,category)
    SELECT merchant,? FROM inbox WHERE email_id=? AND status='review'
    ON CONFLICT(merchant) DO UPDATE SET category=excluded.category`,
          )
          .bind(choice, id),
      )
    commands.push(
      db
        .prepare(
          `INSERT INTO movements (id, merchant, date, amount, category, method,purchase_time)
    SELECT 'resend-' || email_id, merchant, date, amount, ?, method,purchase_time FROM inbox
    WHERE email_id=? AND status='review'`,
        )
        .bind(choice, id),
    )
  }
  commands.push(
    db
      .prepare(
        `UPDATE inbox SET status=?, purchase_time=NULL, merchant=NULL, date=NULL, amount=NULL,
  method=NULL, category=NULL, reason=NULL WHERE email_id=? AND status IN ${choice === null ? "('review','unsupported')" : "('review')"}`,
      )
      .bind(state, id),
  )
  const results = await db.batch(commands)
  return results[results.length - 1].meta.changes === 1
}

export async function receive(env: ImportConfig, id: string, read = fetchMessage) {
  const db = drizzle(env.DB)
  await db.insert(inbox).values({ emailId: id }).onConflictDoNothing()
  if (!env.RESEND_API_KEY || !env.BANK_SENDER || !env.RESEND_INBOX) return
  const pending = and(eq(inbox.emailId, id), eq(inbox.status, 'received'))
  if (!(await db.select().from(inbox).where(pending)).length) return

  // Transient failures leave the row retriable. No message body or headers go to D1.
  const mail = await read(id, env.RESEND_API_KEY)
  if (
    mail.id !== id ||
    !deliveredTo(mail, env.RESEND_INBOX) ||
    !senderMatches(mail.from, env.BANK_SENDER)
  ) {
    await db.update(inbox).set({ status: 'dismissed' }).where(pending)
    return
  }
  const raw = mail.text?.trim() || plainText(mail.html ?? '')
  const purchase = parsePurchase(raw)
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago' }).format(new Date())
  if (!purchase || purchase.date > today || /rechaz|anula|revers|devolu|pendiente/i.test(mail.subject)) {
    await db.update(inbox).set({ status: 'unsupported' }).where(pending)
    return
  }
  const { date, amount, merchant, method, purchaseTime } = purchase
  const remembered = await env.DB.prepare('SELECT category FROM merchant_categories WHERE merchant=?')
    .bind(merchant)
    .first<string>('category')
  const category = remembered ?? purchase.category
  // An opt-in forwarding rule is a trust decision. A Svix signature alone authenticates only Resend.
  const auto =
    env.BANK_IMPORT_MODE === 'auto' &&
    !!category &&
    !!env.OWNER_EMAIL &&
    mail.received_for?.length === 1 &&
    mail.to?.length === 1 &&
    mail.to[0].toLowerCase() === env.OWNER_EMAIL.toLowerCase() &&
    env.OWNER_EMAIL.toLowerCase() !== env.RESEND_INBOX.toLowerCase() &&
    /^(Cargo en Cuenta|Compra con Tarjeta de (Crédito|Débito))$/i.test(mail.subject)
  const key = 'resend-' + id
  const insert = env.DB.prepare(
    `INSERT INTO movements(id,date,merchant,amount,method,category,purchase_time)
    SELECT ?,?,?,?,?,?,? WHERE ?=1 AND EXISTS(SELECT 1 FROM inbox WHERE email_id=? AND status='received')
    AND NOT EXISTS(SELECT 1 FROM movements WHERE date=? AND amount=? AND merchant=? COLLATE NOCASE)`,
  ).bind(
    key,
    date,
    merchant,
    amount,
    method,
    category,
    purchaseTime,
    auto ? 1 : 0,
    id,
    date,
    amount,
    merchant,
  )
  const done = env.DB.prepare(
    `UPDATE inbox SET status='imported' WHERE email_id=? AND status='received'
    AND EXISTS(SELECT 1 FROM movements WHERE id=?)`,
  ).bind(id, key)
  const review = env.DB.prepare(
    `UPDATE inbox SET status='review', purchase_time=?,date=?,merchant=?,amount=?,method=?,category=?,
    reason=CASE WHEN EXISTS(SELECT 1 FROM movements WHERE date=? AND amount=? AND merchant=? COLLATE NOCASE)
    THEN 'duplicate' WHEN ? IS NULL THEN 'unknown' ELSE 'confirm' END WHERE email_id=? AND status='received'`,
  ).bind(purchaseTime, date, merchant, amount, method, category, date, amount, merchant, category, id)
  await env.DB.batch([insert, done, review])
}
