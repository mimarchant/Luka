import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { fetchMessage, ReadFailure, type Received } from './resend.ts'
import { inbox } from './schema.ts'
import { noticeKind, parseNotice, plainText } from './purchase.ts'

export interface ImportConfig {
  DB: D1Database
  RESEND_API_KEY?: string
  RESEND_INBOX?: string
  BANK_SENDER?: string
  BANK_TRANSFER_SENDER?: string
  BANK_IMPORT_MODE?: string
  OWNER_EMAIL: string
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
  if (typeof from !== 'string' || /[\r\n]/.test(from)) return false
  const address = /^[^<>@,]*<([^<>]+)>$/.exec(from.trim())?.[1] ?? from.trim()
  return address.toLowerCase() === expected.trim().toLowerCase()
}

// The webhook signature authenticates Resend. Only trust its top-level receiving
// results, never Authentication-Results or other headers supplied by the sender.
export function automaticMode(mode?: string) {
  return mode === 'verified' || mode === 'auto'
}

function verifiedForward(mail: Received, owner: string, inbox: string) {
  if (!owner?.trim() || owner.trim().toLowerCase() === inbox.toLowerCase()) return false
  if (mail.authentication?.dmarc !== 'pass') return false
  const recipients = mail.received_for
  if (!Array.isArray(recipients) || !Array.isArray(mail.to) || mail.to.length !== 1) return false

  // deliveredTo already established the inbox in received_for. Some forwarders
  // preserve the original To, others rewrite it and include both delivery hops.
  if (senderMatches(mail.to[0], owner)) return recipients.length === 1
  return (
    senderMatches(mail.to[0], inbox) &&
    recipients.length === 2 &&
    recipients.some((address) => senderMatches(address, owner))
  )
}

// Both actions are conditional on the same pending state in a D1 transaction.
export async function resolveImport(
  db: D1Database,
  id: string,
  choice: string | null,
  remember = false,
  suppliedDate: string | null = null,
) {
  const state = choice === null ? 'dismissed' : 'imported'
  const commands = []
  if (choice !== null) {
    const review = await db
      .prepare("SELECT date,method,merchant FROM inbox WHERE email_id=? AND status='review'")
      .bind(id)
      .first()
    if (!review || (!review.date && !suppliedDate)) return false
    if (
      remember &&
      choice !== 'Traspaso' &&
      choice !== 'Sin categoría' &&
      review.method !== 'Transferencia' &&
      review.merchant !== 'Avance en efectivo'
    )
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
    SELECT 'resend-' || email_id, merchant, COALESCE(date,?), amount, ?, method,purchase_time FROM inbox
    WHERE email_id=? AND status='review'`,
        )
        .bind(suppliedDate, choice, id),
    )
  }
  commands.push(
    db
      .prepare(
        `UPDATE inbox SET status=?, purchase_time=NULL, merchant=NULL, date=NULL, amount=NULL,
  method=NULL, category=NULL, reason=NULL WHERE email_id=? AND status IN ${choice === null ? "('review','unsupported','received')" : "('review')"}`,
      )
      .bind(state, id),
  )
  const results = await db.batch(commands)
  return results[results.length - 1].meta.changes === 1
}

export async function receive(env: ImportConfig, id: string, read = fetchMessage) {
  const db = drizzle(env.DB)
  await db.insert(inbox).values({ emailId: id }).onConflictDoNothing()
  return processPending(env, id, read)
}

export async function processPending(env: ImportConfig, id: string, read = fetchMessage) {
  const db = drizzle(env.DB)
  const pending = and(eq(inbox.emailId, id), eq(inbox.status, 'received'))
  if (!(await db.select().from(inbox).where(pending)).length) return false
  const flag = async (reason: string) => {
    await db.update(inbox).set({ reason }).where(pending)
    return true
  }
  if (!env.RESEND_API_KEY?.trim() || !env.BANK_SENDER?.trim() || !env.RESEND_INBOX)
    return flag('unconfigured')

  // Transient failures leave the row retriable. No message body or headers go to D1.
  let mail: Received
  try {
    mail = await read(id, env.RESEND_API_KEY)
  } catch (error) {
    // Keep only the HTTP status. Response bodies and exception messages may contain private data.
    const failure = error instanceof ReadFailure ? error : new ReadFailure()
    await flag(failure.reason)
    throw failure
  }
  if (mail?.id !== id || !deliveredTo(mail, env.RESEND_INBOX)) return flag('mismatch')
  const transfer = noticeKind(mail.subject) === 'Transferencia'
  const expected = transfer ? env.BANK_TRANSFER_SENDER : env.BANK_SENDER
  if (!expected?.trim()) return flag('transfer_unconfigured')
  if (!senderMatches(mail.from, expected)) return flag('sender_changed')
  const raw = mail.text?.trim() || plainText(mail.html ?? '')
  const purchase = parseNotice(raw, mail.subject)
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Santiago' }).format(new Date())
  if (!purchase || (purchase.date && purchase.date > today)) {
    await db.update(inbox).set({ status: 'unsupported', reason: null }).where(pending)
    return true
  }
  const { date, amount, merchant, method, purchaseTime } = purchase
  const remembered = purchase.reviewOnly
    ? null
    : await env.DB.prepare('SELECT category FROM merchant_categories WHERE merchant=?')
        .bind(merchant)
        .first<string>('category')
  const category = remembered ?? purchase.category
  const auto =
    !purchase.reviewOnly &&
    automaticMode(env.BANK_IMPORT_MODE) &&
    (env.BANK_IMPORT_MODE === 'verified' || !!category) &&
    verifiedForward(mail, env.OWNER_EMAIL, env.RESEND_INBOX)
  const key = 'resend-' + id
  const insert = env.DB.prepare(
    `INSERT INTO movements(id,date,merchant,amount,method,category,purchase_time)
    SELECT ?,?,?,?,?,?,? WHERE ?=1 AND EXISTS(SELECT 1 FROM inbox WHERE email_id=? AND status='received')
    AND NOT EXISTS(SELECT 1 FROM movements WHERE date=? AND amount=?
      AND (merchant=? COLLATE NOCASE OR purchase_time IS NULL))`,
  ).bind(
    key,
    date,
    merchant,
    amount,
    method,
    category ?? 'Sin categoría',
    purchaseTime,
    auto ? 1 : 0,
    id,
    date,
    amount,
    merchant,
  )
  const done = env.DB.prepare(
    `UPDATE inbox SET status='imported', reason=NULL WHERE email_id=? AND status='received'
    AND EXISTS(SELECT 1 FROM movements WHERE id=?)`,
  ).bind(id, key)
  const review = env.DB.prepare(
    `UPDATE inbox SET status='review', purchase_time=?,date=?,merchant=?,amount=?,method=?,category=?,
    reason=CASE WHEN EXISTS(SELECT 1 FROM movements WHERE date=? AND amount=? AND merchant=? COLLATE NOCASE)
    THEN 'duplicate' WHEN ? IS NULL THEN 'unknown' ELSE 'confirm' END WHERE email_id=? AND status='received'`,
  ).bind(purchaseTime, date, merchant, amount, method, category, date, amount, merchant, category, id)
  await env.DB.batch([insert, done, review])
  return true
}
