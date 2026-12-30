import type { Movement } from './ledger.ts'

export const months = ['Octubre 2026', 'Noviembre 2026', 'Diciembre 2026']

// Fixed scenarios make each month reproducible, including after an offline reload.
const entries: [number, string, Movement['category'], string, number, number, number][] = [
  [29, 'Jumbo', 'Alimentación', 'Débito', -56800, -49870, -62490],
  [28, 'Uber', 'Transporte', 'Crédito', -7630, -8310, -6890],
  [27, 'Spotify', 'Ocio', 'Crédito', -4990, -4990, -4990],
  [26, 'Café de barrio', 'Alimentación', 'Débito', -3700, -4520, -5200],
  [24, 'Falabella', 'Compras', 'Crédito', -36990, -69990, -45990],
  [21, 'Recarga Bip!', 'Transporte', 'Débito', -20000, -10000, -20000],
  [20, 'Cineplanet', 'Ocio', 'Débito', -11900, -14500, -12500],
  [18, 'Líder', 'Alimentación', 'Débito', -87340, -62200, -89990],
  [15, 'Enel', 'Servicios', 'Transferencia', -22840, -28410, -23550],
  [13, 'Copec', 'Transporte', 'Débito', -58000, -52300, -68500],
  [11, 'Mercado Libre', 'Compras', 'Crédito', -29990, -40990, -32990],
  [10, 'Internet hogar', 'Servicios', 'Débito', -18990, -18990, -18990],
  [8, 'Teatro', 'Ocio', 'Crédito', -32000, -21000, -39000],
  [6, 'Feria libre', 'Alimentación', 'Débito', -27500, -31000, -38500],
  [5, 'Gastos comunes', 'Hogar', 'Transferencia', -58700, -67900, -64200],
  [3, 'Arriendo', 'Hogar', 'Transferencia', -350000, -350000, -350000],
  [1, 'Sueldo', 'Ingreso', 'Transferencia', 1570000, 1620000, 1800000],
]

export function demoMonth(index: number): Movement[] {
  return entries.map(([day, merchant, category, method, ...amounts]) => {
    const date = '2026-' + (index + 10) + '-' + String(day).padStart(2, '0')
    return { id: date + '-' + merchant, date, merchant, category, method, amount: amounts[index] }
  })
}
