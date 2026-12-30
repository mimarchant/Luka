import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { Movement } from '../src/ledger.ts'

export const movements = sqliteTable('movements', {
  id: text('id').primaryKey(),
  date: text('date').notNull(),
  merchant: text('merchant').notNull(),
  method: text('method').notNull(),
  amount: integer('amount').notNull(),
  category: text('category').$type<Movement['category']>().notNull(),
})

export const inbox = sqliteTable('inbox', {
  emailId: text('email_id').primaryKey(),
  receivedAt: integer('received_at')
    .notNull()
    .default(sql`(unixepoch())`),
})
