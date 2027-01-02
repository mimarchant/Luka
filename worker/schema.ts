import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { Movement } from '../src/ledger.ts'

export const movements = sqliteTable('movements', {
  creditCategory: text('credit_category').$type<Exclude<Movement['category'], 'Ingreso'>>(),
  purchaseTime: text('purchase_time'),
  id: text('id').primaryKey(),
  date: text('date').notNull(),
  merchant: text('merchant').notNull(),
  method: text('method').notNull(),
  amount: integer('amount').notNull(),
  category: text('category').$type<Movement['category']>().notNull(),
})

export const inbox = sqliteTable('inbox', {
  status: text('status').notNull().default('received'),
  date: text('date'),
  merchant: text('merchant'),
  amount: integer('amount'),
  method: text('method'),
  category: text('category'),
  reason: text('reason'),
  purchaseTime: text('purchase_time'),
  emailId: text('email_id').primaryKey(),
  receivedAt: integer('received_at')
    .notNull()
    .default(sql`(unixepoch())`),
})

export const merchantCategories = sqliteTable('merchant_categories', {
  merchant: text('merchant').primaryKey(),
  category: text('category').notNull(),
})
