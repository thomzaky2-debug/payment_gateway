import assert from 'node:assert/strict'
import test from 'node:test'
import { parseVodafoneCashPaymentLink } from './vodafoneCashPaymentLink.js'

test('normalizes the Ana Vodafone transfer share format to HTTPS', () => {
  const secure = 'https://vf.eg/vfcash?id=mt&qrId=TestQr01'
  assert.equal(parseVodafoneCashPaymentLink(' http://vf.eg/vfcash?id=mt&qrId=TestQr01 '), secure)
  assert.equal(parseVodafoneCashPaymentLink('https://vf.eg/vfcash?qrId=TestQr01&id=mt'), secure)
})

test('rejects unrelated destinations and unexpected transfer parameters', () => {
  for (const value of [
    'https://vf.eg.example.com/vfcash?id=mt&qrId=TestQr01',
    'https://vf.eg@unrelated.example/vfcash?id=mt&qrId=TestQr01',
    'https://vf.eg/vfcash?id=mt',
    'https://vf.eg/vfcash?id=mt&qrId=TestQr01&qrId=Other',
    'https://vf.eg/vfcash?id=mt&qrId=TestQr01&redirect=https://unrelated.example',
    'https://vf.eg/vfcash?id=mt&qrId=%0A',
  ]) assert.equal(parseVodafoneCashPaymentLink(value), null, value)
})
