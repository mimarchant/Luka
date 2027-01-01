export { classify, noticeKind, parseNotice, parsePurchase } from '../src/notice.ts'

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
