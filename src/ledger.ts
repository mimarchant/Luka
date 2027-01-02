export const categories = {
  Hogar: '#17b398',
  Alimentación: '#9883ef',
  Transporte: '#ffac54',
  Compras: '#589ef8',
  Ocio: '#f57791',
  Servicios: '#63cbe2',
  'Sin categoría': '#94a3b8',
} as const
export type Category = keyof typeof categories
export const categoryNames = Object.keys(categories) as Category[]

// D1 supports this placeholder only for outgoing purchases.
export const refundCategories = categoryNames.filter((name) => name !== 'Sin categoría')

export interface Movement {
  id: string
  merchant: string
  date: string
  amount: number
  category: Category | 'Ingreso' | 'Traspaso'
  method: string
  purchaseTime?: string | null
}

export function kind(row: Pick<Movement, 'category' | 'amount'>) {
  if (row.category === 'Traspaso') return row.amount < 0 ? 'Traspaso saliente' : 'Traspaso entrante'
  if (row.category === 'Ingreso') return 'Ingreso'
  return row.amount > 0 ? 'Devolución' : 'Gasto'
}

export function summarize(rows: Movement[]) {
  const income = rows.reduce((sum, row) => sum + (row.category === 'Ingreso' ? row.amount : 0), 0)
  const breakdown = categoryNames
    .map((name) => {
      const items = rows.filter((row) => row.category === name)
      const total = items.reduce((sum, row) => sum - row.amount, 0)
      return { name, total, count: items.length, share: 0 }
    })
    .sort((a, b) => b.total - a.total)
  const expenses = breakdown.reduce((sum, row) => sum + row.total, 0)
  const positive = breakdown.reduce((sum, row) => sum + Math.max(0, row.total), 0)
  for (const item of breakdown) if (item.total > 0) item.share = item.total / positive
  const spend = Math.max(0, expenses)
  const count = rows.filter((row) => kind(row) === 'Gasto').length
  const leading = breakdown.find((item) => item.total > 0)
  return { income, expenses, balance: income - expenses, breakdown, spend, count, leading }
}

const formatter = new Intl.NumberFormat('es-CL', { currency: 'CLP', style: 'currency' })
export function clp(amount: number) {
  return (amount < 0 ? '−' : '') + formatter.format(Math.abs(amount))
}

function normalize(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}

export function matches(row: Movement, query: string, filter: string) {
  return (
    (!filter || row.category === filter) &&
    normalize([row.merchant, row.method, row.category, kind(row)].join(' ')).includes(normalize(query))
  )
}
