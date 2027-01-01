import test from 'node:test'
import assert from 'node:assert/strict'
import { batchLines, parseStatement, exportCsv, reconcile } from '../src/statement.ts'
import { today, monthList } from '../src/dates.ts'
import { summarize } from '../src/ledger.ts'
import { parseNotice } from '../worker/purchase.ts'
test('Santiago crosses year at local midnight and keeps indexes', () => {
  const first = monthList(today(new Date('2027-01-01T02:59:59Z')))
  const next = monthList(today(new Date('2027-01-01T03:00:00Z')))
  assert.equal(first.at(-1).key, '2026-12')
  assert.equal(next.at(-1).key, '2027-01')
  assert.deepEqual(next.slice(0, -1), first)
})
test('refunds reduce expenses without inflating income, transfers do not change flow', () => {
  const rows = [
    ['Ingreso', 500],
    ['Ocio', -200],
    ['Ocio', 50],
    ['Traspaso', -200],
    ['Traspaso', 100],
    ['Hogar', 300],
  ].map(([category, amount]) => ({ category, amount }))
  const totals = summarize(rows)
  assert.equal(totals.income, 500)
  assert.equal(totals.expenses, -150)
  assert.equal(totals.balance, 650)
  assert.equal(totals.breakdown[0].total, 150)
  assert.equal(totals.breakdown[0].share, 1)
  assert.equal(totals.breakdown.at(-1).share, 0)
})
test('reconcile CLP, match only once, keep credit and same-day conflicts separate', () => {
  const csv =
    '\uFEFFFecha;Descripción;Cargo;Abono\r\n01/02/2024;"Café; uno";$1.200;\r\n01/02/2024;"Café; uno";$1.200;\r\n2024-02-01;Sueldo;;120.000\r\n'
  const lines = parseStatement(csv, '2024-02')
  assert.equal(lines[1].occurrence, 2)
  assert.equal(batchLines(reconcile(lines, []).choices, [lines[1]])[0].occurrence, 1)
  assert.equal(batchLines(reconcile(lines, [lines[0]]).choices, [lines[1]])[0].occurrence, 2)
  assert.equal(lines[0].amount, -1200)
  assert.equal(lines[2].amount, 120000)
  const { choices, unmatched } = reconcile(lines, [
    { ...lines[2], method: 'Crédito' },
    lines[0],
    { ...lines[1], merchant: 'Otro' },
  ])
  assert.equal(choices[0].match, lines[0])
  assert.equal(choices[1].match, undefined)
  assert.equal(choices[1].candidates.length, 1)
  assert.equal(choices[2].match, undefined)
  assert.equal(unmatched.length, 1)
  assert.equal(
    parseStatement('Fecha,Glosa,Monto\n01-02-2024,"A, ""B""",-500', '2024-02')[0].merchant,
    'A, "B"',
  )
})
test('reject ambiguous inputs, invalid dates, fractions and USD before any import', () => {
  for (const line of [
    '31/02/2024;Tienda;3;CLP',
    '02/03/2024;Tienda;10;CLP',
    '01/02/2024;Tienda;5;USD',
    '01/02/2024;Tienda;3.99;CLP',
    '01/02/2024;Tienda;0;CLP',
    '01/02/2024;"Tienda;3;CLP',
  ])
    assert.throws(() => parseStatement('Fecha;Glosa;Monto;Moneda\n' + line, '2024-02'))
  assert.throws(() => parseStatement('Fecha;Glosa;Cargo;Abono\n01/02/2024;x;5;8', '2024-02'))
})
test('CSV protects descriptions from spreadsheet formulas and preserves refunds', () => {
  const csv = exportCsv([
    { date: '2024-02-01', merchant: '=1+1', amount: 400, category: 'Ocio', method: 'Manual' },
  ])
  const [row] = parseStatement(csv, '2024-02')
  assert.equal(row.category, 'Ocio')
  assert.equal(row.merchant, "'=1+1")
})
test('notices reject failed transfers, USD and malformed advances', () => {
  const body =
    'Se ha realizado un avance por $4.500 con Tarjeta de Crédito ****0000 el 15/03/2024 07:18.'
  for (const text of [
    body + body,
    body.replace('$', 'USD $'),
    body.replace('15/03', '31/02'),
    body + ' anulado',
  ])
    assert.equal(parseNotice(text, 'Avance con Tarjeta de Crédito'), null)
  assert.equal(
    parseNotice('Transferencia rechazada. Monto $3.500', 'Comprobante de Transferencia a terceros'),
    null,
  )
})
