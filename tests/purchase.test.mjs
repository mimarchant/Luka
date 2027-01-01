import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parsePurchase, classify, plainText } from '../worker/purchase.ts'
const sample =
  'Se ha realizado una compra por $37.890 con cargo a\nCuenta ****0000 en LÍDER el 12/02/2025 15:32.'
test('CLP, dates and merchants are extracted without storing card digits', () => {
  assert.deepEqual(parsePurchase(sample), {
    method: 'Cuenta',
    purchaseTime: '15:32',
    merchant: 'LÍDER',
    date: '2025-02-12',
    amount: -37890,
    category: 'Alimentación',
  })
  assert.equal(parsePurchase(sample.replace('Cuenta', 'Tarjeta de Crédito')).method, 'Crédito')
  assert.equal(
    parsePurchase(
      plainText(
        '<p>' +
          sample.replace('Cuenta', 'Tarjeta de D&eacute;bito').replace('$37.890', '<b>$37890</b>') +
          '</p>',
      ),
    ).method,
    'Débito',
  )
  assert.equal(classify('Uber Eats Chile'), 'Alimentación')
  assert.equal(classify('UBER TRIP'), 'Transporte')
  assert.equal(classify('Desconocido'), null)
})
test('ambiguous, invalid, foreign currency or rejected messages are excluded', () => {
  for (const modified of [
    sample + sample,
    'rechazada ' + sample,
    sample.replace('37.890', '3.99'),
    sample.replace('$', 'USD $'),
    sample.replace('12/02', '30/02'),
    sample.replace('LÍDER', '999999999'),
    sample.replace('15:32', '25:00'),
  ]) {
    assert.equal(parsePurchase(modified), null)
  }
})
test('Cargo en Cuenta preserves local time and discards the greeting and masked account', () => {
  const message =
    'Persona de prueba:\nTe informamos que se ha realizado una compra por $6.250 con cargo a Cuenta ****0000 en TIENDA EJEMPLO el 18/11/2025 09:05.\nRevisa Saldos y Movimientos en App Mi Banco o Banco en Línea.'
  assert.deepEqual(parsePurchase(message), {
    method: 'Cuenta',
    amount: -6250,
    merchant: 'TIENDA EJEMPLO',
    date: '2025-11-18',
    purchaseTime: '09:05',
    category: null,
  })
})

test('the four synthetic notices use the same reader as the Worker', async () => {
  const { samples, parseNotice } = await import('../src/notice.ts')
  const notices = samples.map((s) => parseNotice(s.text, s.subject))
  assert.deepEqual(
    notices.map((r) => r?.amount),
    [-6250, -4800, -10000, -2500],
  )
  assert.deepEqual(
    notices.map((r) => r?.category),
    ['Alimentación', 'Ocio', 'Traspaso', null],
  )
  assert.equal(notices[3].date, null)
})
test('missing configuration takes precedence over historical deliveries', async () => {
  const { connectionLabel } = await import('../src/notice.ts')
  const config = { receiving: true, reading: true, automatic: false, lastReceived: 123 }
  assert.equal(connectionLabel({ ...config, receiving: false }), 'Recepción sin configurar')
  assert.equal(connectionLabel({ ...config, reading: false }), 'Falta configurar la lectura')
  assert.equal(connectionLabel({ ...config, lastReceived: null }), 'Esperando el primer aviso')
  assert.equal(connectionLabel(config), 'Avisos recibidos')
})

test('subjects must agree with the kind of notice in the body', async () => {
  const { parseNotice, samples } = await import('../src/notice.ts')
  for (const item of samples) {
    for (const other of samples) {
      if (item !== other) assert.equal(parseNotice(item.text, other.subject), null)
    }
    assert.equal(parseNotice(item.text, 'Re: ' + item.subject), null)
    assert.equal(parseNotice(item.text, item.subject + ' pendiente'), null)
    assert.ok(parseNotice(item.text, '  ' + item.subject.toUpperCase().normalize('NFD') + '  '))
  }
})

test('outgoing transfer subject is distinct from the receipt heading and other notifications', async () => {
  const { samples, parseNotice } = await import('../src/notice.ts')
  const { text } = samples[3]
  for (const subject of ['Transferencia a Terceros', 'Comprobante de Transferencia a terceros']) {
    const item = parseNotice(text, subject)
    assert.equal(item.method, 'Transferencia')
    assert.equal(item.amount, -2500)
    assert.equal(item.reviewOnly, true)
    assert.equal(item.date, null)
  }
  for (const subject of ['Aviso de transferencia de fondos', 'Re: Transferencia a Terceros', 'Transferencia a Terceros rechazada']) {
    assert.equal(parseNotice(text, subject), null)
  }
})
