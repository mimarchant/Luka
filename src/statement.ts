import { today, validDate } from './dates.ts'
import { categoryNames, type Movement } from './ledger.ts'

export type Line = Pick<Movement, 'date' | 'merchant' | 'amount' | 'category'> & { occurrence: number }
function key(text: string) {
  return text.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ')
}

// Read a single physical line. Reject malformed quoting and multiline records.
function fields(line: string, sep: string) {
  const cells: string[] = []
  let value = '',
    quoted = false,
    closed = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch !== '"') value += ch
      else if (line[i + 1] === '"') {
        value += '"'
        i++
      } else {
        quoted = false
        closed = true
      }
    } else if (ch === sep) {
      cells.push(value.trim())
      value = ''
      closed = false
    } else if (ch === '"' && !closed && !value) quoted = true
    else if (ch === '"' || (closed && ch.trim())) throw new Error('Comillas incorrectas.')
    else value += ch
  }
  if (quoted) throw new Error('Hay una celda sin cerrar o con salto de línea.')
  return [...cells, value.trim()]
}
function pesos(raw: string) {
  const match = /^([+-]?)\$? *(\d+|\d{1,3}(?:\.\d{3})+)$/.exec(raw)
  if (!match) throw new Error('Usa pesos enteros sin decimales.')
  const value = Number(match[1] + match[2].replaceAll('.', ''))
  if (!Number.isSafeInteger(value) || Math.abs(value) > 999999999)
    throw new Error('Monto fuera de rango.')
  return value
}
export function parseStatement(csv: string, month: string, limit = today()): Line[] {
  const lines = csv
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split(/\r\n?|\n/)
  if (lines.length < 2 || lines.length > 1001)
    throw new Error('Elige una cartola de 1 a 1.000 movimientos.')
  const sep = [';', ',', '\t'].find((s) => lines[0].includes(s))
  if (!sep) throw new Error('Faltan encabezados separados por punto y coma, coma o tabulación.')
  const headers = fields(lines[0], sep).map(key)
  function column(...names: string[]) {
    const matches = headers.flatMap((h, i) => (names.includes(h) ? [i] : []))
    if (matches.length > 1) throw new Error('Hay columnas ambiguas o repetidas.')
    return matches[0] ?? -1
  }
  const dateIndex = column('fecha', 'fecha movimiento', 'fecha de movimiento')
  const label = column('descripcion', 'glosa', 'comercio', 'detalle', 'descripcion movimiento')
  const net = column('monto', 'importe', 'monto clp')
  const debit = column('cargo', 'cargos', 'cargos y cheques', 'debito')
  const credit = column('abono', 'abonos', 'depositos y abonos', 'credito')
  const currency = column('moneda', 'divisa')
  const group = column('categoria')
  if (
    headers.some((h) => /usd|dolar|eur/.test(h)) ||
    dateIndex < 0 ||
    label < 0 ||
    (net < 0 ? debit < 0 || credit < 0 : debit >= 0 || credit >= 0)
  )
    throw new Error('Usa Fecha, Descripción y Monto o las dos columnas Cargo y Abono en CLP.')
  const occurrences = new Map<string, number>()
  return lines.slice(1).map((line, index) => {
    try {
      const row = fields(line, sep)
      if (row.length !== headers.length) throw new Error('El número de columnas cambió.')
      if (currency >= 0 && key(row[currency]) !== 'clp') throw new Error('Solo se admite CLP.')
      const date = row[dateIndex].replace(/^(\d{2})[/-](\d{2})[/-](\d{4})$/, '$3-$2-$1')
      if (!validDate(date) || date > limit || date.slice(0, 7) !== month)
        throw new Error('Revisa la fecha y el mes seleccionado.')
      const merchant = row[label]
      if (!merchant || merchant.length > 80 || /[\p{Cc}\uFFFD]/u.test(merchant))
        throw new Error('Revisa la descripción y la codificación UTF-8.')
      let amount: number
      if (net >= 0) amount = pesos(row[net])
      else {
        const outgoing = pesos(row[debit] || '0'),
          incoming = pesos(row[credit] || '0')
        if (outgoing < 0 || incoming < 0 || (outgoing && incoming))
          throw new Error('Usa solo un cargo o un abono positivo.')
        amount = incoming - outgoing
      }
      if (!amount) throw new Error('Falta un monto distinto de cero.')
      const id = JSON.stringify([date, amount, merchant])
      const occurrence = (occurrences.get(id) ?? 0) + 1
      occurrences.set(id, occurrence)
      const category = [...categoryNames, 'Traspaso', 'Ingreso'].find(
        (c) => c === row[group] && (amount > 0 ? c !== 'Sin categoría' : c !== 'Ingreso'),
      ) as Movement['category'] | undefined
      return {
        date,
        merchant,
        amount,
        occurrence,
        category: category ?? (amount > 0 ? 'Ingreso' : 'Compras'),
      }
    } catch (err) {
      throw new Error(
        'Fila ' + (index + 2) + '. ' + (err instanceof Error ? err.message : 'Datos inválidos.'),
      )
    }
  })
}

export function onStatement(row: Movement) {
  return row.method !== 'Crédito' && row.method !== 'Efectivo'
}

export function reconcile(lines: Line[], rows: Movement[]) {
  const available = new Set(rows.filter(onStatement))
  const choices = lines.map((line, index) => {
    const candidates = Array.from(available).filter(
      (r) => r.date === line.date && r.amount === line.amount,
    )
    const match = candidates.find((r) => key(r.merchant) === key(line.merchant))
    if (match) available.delete(match)
    return { line, match, candidates, index }
  })
  return { choices, unmatched: [...available] }
}

// Identical lines are interchangeable. Assign consecutive slots even when
// the last checkbox was the first selected, so a later batch can add the rest.
export function batchLines(choices: ReturnType<typeof reconcile>['choices'], selected: Line[]) {
  const seen = new Map<string, number>()
  const batch: Line[] = []
  for (const { line, match } of choices) {
    if (!match && !selected.includes(line)) continue
    const id = JSON.stringify([line.date, line.amount, line.merchant])
    const occurrence = (seen.get(id) ?? 0) + 1
    seen.set(id, occurrence)
    if (!match) batch.push({ ...line, occurrence })
  }
  return batch
}

export function exportCsv(rows: Movement[]) {
  const quote = (text: string) =>
    '"' + (/^[\s\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"'
  return (
    '\uFEFFFecha;Descripción;Monto;Categoría;Método\r\n' +
    rows
      .map((r) => [r.date, quote(r.merchant), r.amount, quote(r.category), quote(r.method)].join(';'))
      .join('\r\n')
  )
}
