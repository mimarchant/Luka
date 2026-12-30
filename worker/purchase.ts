import type { Category } from '../src/ledger.ts'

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

// Treat HTML as untrusted input. Never render it or request its linked resources.
export function plainText(html: string) {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^<>]{1,2048}>/g, ' ')
    .replace(/&(?:nbsp|#160|#xA0);/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&eacute;/gi, 'é')
    .replace(/&iacute;/gi, 'í')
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
    /\bse ha realizado una compra por (?:CLP ?)?\$ ?(\d{1,3}(?:\.\d{3}){1,2}|\d{1,9}) con (?:cargo a |tu )(?:tu )?(cuenta|tarjeta de (?:d[eé]bito|cr[eé]dito))(?: (?:terminada en )?[*X•]{2,12} ?\d{4})? en (.{1,80}?) el (\d\d)[/-](\d\d)[/-](20\d\d) (?:a las )?([01]\d|2[0-3]):([0-5]\d)(?=[. ]|$)/i.exec(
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
