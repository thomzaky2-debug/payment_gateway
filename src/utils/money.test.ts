import test from 'node:test'
import assert from 'node:assert/strict'
import { formatAmount, currencyLabel, formatMoney } from './money.js'

test('amounts keep two decimals and gain thousands separators', () => {
  assert.equal(formatAmount(150), '150.00')
  assert.equal(formatAmount(1250.5), '1,250.50')
  assert.equal(formatAmount('99.9'), '99.90')
  assert.equal(formatAmount(0), '0.00')
  assert.equal(formatAmount(1234567.891), '1,234,567.89')
})

test('missing or unusable amounts render as zero rather than NaN', () => {
  assert.equal(formatAmount(null), '0.00')
  assert.equal(formatAmount(undefined), '0.00')
  assert.equal(formatAmount(Number.NaN), '0.00')
  assert.equal(formatAmount('not-a-number'), '0.00')
})

test('the currency follows the number and matches the language', () => {
  const plain = (value: string) => value.replace(/[\u2066-\u2069]/g, '')
  assert.equal(formatMoney(150, false), '150.00 EGP')
  assert.equal(plain(formatMoney(150, true)), '150.00 جنيه')
  assert.equal(currencyLabel(false), 'EGP')
  assert.equal(currencyLabel(true), 'جنيه')
  assert.equal(plain(formatMoney(1250.5, true)), '1,250.50 جنيه')
})

test('arabic amounts are isolated so the number stays first in an RTL block', () => {
  const arabic = formatMoney(150, true)
  assert.equal(arabic.startsWith('\u2067'), true)
  assert.equal(arabic.endsWith('\u2069'), true)
  assert.equal(arabic.indexOf('150.00') < arabic.indexOf('جنيه'), true)
})
