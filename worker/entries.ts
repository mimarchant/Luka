import { categories, type Category, type Movement } from '../src/ledger.ts'
import { validDate, today } from '../src/dates.ts'
import type { movements } from './schema.ts'

export function category(value: unknown): value is Category {
  return typeof value === 'string' && Object.hasOwn(categories, value)
}

// In the original schema every credit has category Ingreso. Only exceptions
// need credit_category. Never expose both representations in the API.
export function present({ creditCategory, ...row }: typeof movements.$inferSelect): Movement {
  return { ...row, category: creditCategory ?? row.category }
}
export function entry(input: unknown, limit = today()) {
  if (!input || typeof input !== 'object') return null
  const { date, merchant, amount, category: label } = input as Record<string, unknown>
  if (
    !validDate(date) ||
    date > limit ||
    typeof merchant !== 'string' ||
    !merchant.trim() ||
    merchant.length > 80 ||
    /\p{Cc}/u.test(merchant) ||
    typeof amount !== 'number' ||
    !Number.isSafeInteger(amount) ||
    !amount ||
    (amount > 0 && label === 'Sin categoría') ||
    Math.abs(amount) > 999999999 ||
    !(category(label) || label === 'Traspaso' || (amount > 0 && label === 'Ingreso'))
  )
    return null
  return {
    date,
    merchant: merchant.trim(),
    amount,
    category: (amount > 0 ? 'Ingreso' : label) as Movement['category'],
    creditCategory: amount > 0 && label !== 'Ingreso' ? label : null,
  } as const
}

// Repeat imports have stable IDs, even after an edit or category change.
// Occurrence distinguishes two identical lines in the same file.
export async function importLines(db: D1Database, input: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > 40) return null
  const commands = []
  const limit = today()
  let month = ''
  for (const row of input) {
    const values = entry(row, limit)
    if (!values || !Number.isInteger(row.occurrence) || row.occurrence < 1 || row.occurrence > 1000)
      return null
    const { date, merchant, amount, category, creditCategory } = values
    month ||= date.slice(0, 7)
    if (month !== date.slice(0, 7)) return null
    const content = new TextEncoder().encode(JSON.stringify([date, amount, merchant, row.occurrence]))
    const digest = await crypto.subtle.digest('SHA-256', content)
    const id =
      'csv-' + Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
    commands.push(
      db
        .prepare(
          `INSERT INTO movements(id,date,merchant,amount,category,credit_category,method)
    SELECT ?,?,?,?,?,?,'Cartola' WHERE
    (SELECT count(*) FROM movements WHERE date=? AND amount=? AND merchant=? COLLATE NOCASE
      AND method NOT IN ('Crédito','Efectivo')) < ?
    ON CONFLICT(id) DO NOTHING`,
        )
        .bind(
          id,
          date,
          merchant,
          amount,
          category,
          creditCategory,
          date,
          amount,
          merchant,
          row.occurrence,
        ),
    )
  }
  const results = await db.batch(commands)
  return results.reduce((n, r) => n + r.meta.changes, 0)
}
