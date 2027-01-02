import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize, matches, clp } from '../src/ledger.ts'
import { demoMonth, months } from '../src/demo.ts'

test('CLP uses thousands separators and no cents', () => {
  assert.equal(clp(1234567), '$1.234.567')
  assert.equal(clp(-4590), '−$4.590')
})
test('income is excluded from spending even in a deficit', () => {
  const rows = demoMonth(2)
  const result = summarize([rows[0], { ...rows.at(-1), amount: 1000 }])
  assert.equal(result.balance, -61490)
  assert.equal(result.expenses, 62490)
  assert.equal(result.breakdown[0].share, 1)
})
test('no spending means zero shares', () => {
  assert.ok(summarize([]).breakdown.every((item) => item.share === 0))
})
test('transaction keys are stable and every expense is accounted for', () => {
  const all = months.flatMap((_, i) => demoMonth(i))
  assert.equal(new Set(all.map((row) => row.id)).size, all.length)
  const totals = summarize(all)
  assert.equal(
    totals.breakdown.reduce((sum, item) => sum + item.total, 0),
    totals.expenses,
  )
})
test('changing a category moves the amount only once', () => {
  const rows = demoMonth(2)
  const before = summarize(rows)
  rows[0].category = 'Ocio'
  const after = summarize(rows)
  assert.equal(before.balance, after.balance)
  const amount = (result) => result.breakdown.find((item) => item.name === 'Ocio').total
  assert.equal(amount(after) - amount(before), 62490)
})
test('search ignores accents and respects the category filter', () => {
  const cafe = demoMonth(2)[3]
  assert.ok(matches(cafe, ' CAFE ', 'Alimentación'))
  assert.ok(!matches(cafe, 'cafe', 'Compras'))
})

test('monthly spending needs no income and includes uncategorized purchases exactly once', () => {
  const rows = [{ category: 'Alimentación', amount: -23450 }]
  const one = summarize(rows)
  assert.equal(one.spend, 23450)
  assert.equal(one.count, 1)
  assert.equal(one.leading.name, 'Alimentación')
  const totals = summarize([
    ...rows,
    { category: 'Ingreso', amount: 50000 },
    { category: 'Traspaso', amount: -6000 },
    { category: 'Sin categoría', amount: -1550 },
    { category: 'Alimentación', amount: 5000 },
  ])
  assert.equal(totals.spend, 20000)
  assert.equal(totals.count, 2)
  assert.equal(totals.leading.total, 18450)
  assert.equal(totals.breakdown[1].share, 1550 / 20000)
  assert.equal(summarize([{ category: 'Ocio', amount: 150 }]).spend, 0)
  assert.equal(summarize([]).leading, undefined)
})
