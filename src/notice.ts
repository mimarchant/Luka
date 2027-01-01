import { validDate } from './dates.ts'
import type { Category } from './ledger.ts'

const rules: [RegExp, Category][] = [
  [
    /^(UBER\s*\*?\s*EATS|PEDIDOSYA|RAPPI|JUMBO|LIDER|SANTA ISABEL|TOTTUS|UNIMARC|STARBUCKS)\b/,
    'Alimentación',
  ],
  [/^(UBER|CABIFY|DIDI|COPEC|SHELL|BIP)\b/, 'Transporte'],
  [/^(SPOTIFY|STEAM|NETFLIX|CINEPLANET|CINEMARK)\b/, 'Ocio'],
  [/^(FALABELLA|RIPLEY|PARIS|MERCADO\s?LIBRE)\b/, 'Compras'],
  [/^(ENEL|AGUAS ANDINAS|ENTEL|MOVISTAR|WOM)\b/, 'Servicios'],
]
export function classify(merchant: string) {
  const key = merchant.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
  return rules.find(([pattern]) => pattern.test(key))?.[1] ?? null
}

export function parsePurchase(raw: string) {
  const body = raw.normalize('NFC').replace(/\s+/g, ' ').trim()
  if (
    body.length > 50000 ||
    /\b(?:rechazad[ao]|anulad[ao]|revers[ao]|pendiente|devolución|intento|USD|dólares|transferencia)\b/i.test(
      body,
    )
  )
    return null
  if (body.match(/\bcompra por\b/gi)?.length !== 1) return null
  const match =
    /\bse ha realizado una compra por (?:CLP ?)?\$ ?(\d{1,3}(?:\.\d{3}){1,2}|\d{1,9}) con (?:cargo a )?(?:tu )?(cuenta|tarjeta de (?:d[eé]bito|cr[eé]dito))(?: (?:terminada en )?[*X•]{2,12} ?\d{4})? en (.{1,80}?) el (\d\d)[/-](\d\d)[/-](20\d\d) (?:a las )?([01]\d|2[0-3]):([0-5]\d)(?=[. ]|$)/i.exec(
      body,
    )
  if (!match) return null
  const [, price, card, description, day, month, year, hour, minute] = match
  const date = year + '-' + month + '-' + day
  const instant = new Date(date)
  if (!Number.isFinite(instant.valueOf()) || instant.toISOString().slice(0, 10) !== date) return null
  const amount = -Number(price.replaceAll('.', ''))
  const merchant = description.trim()
  if (!amount || !merchant || /[<>@]|\d{7}|https?:|\p{C}/iu.test(merchant)) return null
  const method = /cuenta/i.test(card) ? 'Cuenta' : /cr[eé]dito/i.test(card) ? 'Crédito' : 'Débito'
  return {
    amount,
    merchant,
    date,
    purchaseTime: hour + ':' + minute,
    method,
    category: classify(merchant),
  }
}

export function noticeKind(subject: string) {
  if (typeof subject !== 'string') return null
  const title = subject.normalize('NFC').trim().replace(/\s+/g, ' ')
  if (/^Cargo en Cuenta$/i.test(title)) return 'Cuenta'
  if (/^Compra con Tarjeta de Cr[eé]dito$/i.test(title)) return 'Crédito'
  if (/^Compra con Tarjeta de D[eé]bito$/i.test(title)) return 'Débito'
  if (/^Avance con Tarjeta de Cr[eé]dito$/i.test(title)) return 'Avance'
  if (/^(?:Comprobante de )?Transferencia a terceros$/i.test(title)) return 'Transferencia'
  return null
}

// A transfer receipt contains beneficiary identifiers and a free-form message.
// Only extract the amount. Never infer its date from delivery time.
export function parseNotice(raw: string, subject: string) {
  const kind = noticeKind(subject)
  if (!kind) return null
  const body = raw.normalize('NFC').replace(/\s+/g, ' ').trim()
  if (
    body.length > 50000 ||
    /rechaz|anula|revers|devolu|pendiente|intento|\bUSD\b|d[oó]lares/i.test(subject + ' ' + body)
  )
    return null
  if (/\btransferencia\b/i.test(body)) {
    if (
      kind !== 'Transferencia' ||
      !/has realizado una transferencia a terceros en forma exitosa con el siguiente detalle:? origen\b/i.test(
        body,
      ) ||
      !/\bdestino\b/i.test(body) ||
      body.match(/\bmonto\b/gi)?.length !== 1 ||
      /\b(?:compra|avance) por\b/i.test(body)
    )
      return null
    const value = /\bmonto \$ ?(\d{1,3}(?:\.\d{3}){1,2}|\d{1,9})(?= mensaje\b|$)/i.exec(body)
    const amount = value && -Number(value[1].replaceAll('.', ''))
    if (!amount) return null
    return {
      merchant: 'Transferencia a terceros',
      method: 'Transferencia',
      amount,
      date: null,
      purchaseTime: null,
      category: null,
      reviewOnly: true,
    }
  }
  if (/\bavance por\b/i.test(body)) {
    if (
      kind !== 'Avance' ||
      body.match(/\b(?:compra|avance) por\b/gi)?.length !== 1
    )
      return null
    const found =
      /\bse ha realizado un avance por \$ ?(\d{1,3}(?:\.\d{3}){1,2}|\d{1,9}) con tarjeta de cr[eé]dito [*X•]{2,12} ?\d{4} el (\d\d)\/(\d\d)\/(20\d\d) ([01]\d|2[0-3]):([0-5]\d)(?=[. ]|$)/i.exec(
        body,
      )
    if (!found) return null
    const [, value, d, m, y, h, min] = found
    const amount = -Number(value.replaceAll('.', ''))
    const date = y + '-' + m + '-' + d
    if (!amount || !validDate(date)) return null
    return {
      merchant: 'Avance en efectivo',
      method: 'Crédito',
      date,
      purchaseTime: h + ':' + min,
      amount,
      category: 'Traspaso',
      reviewOnly: true,
    }
  }
  const purchase = parsePurchase(body)
  return purchase?.method === kind ? { ...purchase, reviewOnly: false } : null
}

export interface Connection {
  receiving: boolean
  reading: boolean
  transferSender: boolean
  automatic: boolean
  lastReceived: number | null
}
export function connectionLabel(status: Connection) {
  if (!status.receiving) return 'Recepción sin configurar'
  if (!status.reading) return 'Falta configurar la lectura'
  if (!status.lastReceived) return 'Esperando el primer aviso'
  return 'Avisos recibidos'
}
export const samples = [
  {
    label: 'Cargo en cuenta',
    subject: 'Cargo en Cuenta',
    text: 'Se ha realizado una compra por $6.250 con cargo a Cuenta ****0000 en JUMBO el 18/11/2025 09:05.',
  },
  {
    label: 'Compra a crédito',
    subject: 'Compra con Tarjeta de Crédito',
    text: 'Se ha realizado una compra por $4.800 con Tarjeta de Crédito ****0000 en CINEPLANET el 18/11/2025 15:30.',
  },
  {
    label: 'Avance en cajero',
    subject: 'Avance con Tarjeta de Crédito',
    text: 'Se ha realizado un avance por $10.000 con Tarjeta de Crédito ****0000 el 18/11/2025 11:30.',
  },
  {
    label: 'Transferencia a terceros',
    subject: 'Transferencia a Terceros',
    text: 'Comprobante de Transferencia a terceros. Has realizado una transferencia a terceros en forma exitosa con el siguiente detalle: Origen Cuenta de prueba Destino Persona de prueba Monto $2.500 Mensaje Ejemplo.',
  },
] as const
