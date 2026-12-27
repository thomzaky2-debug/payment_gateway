import test from 'node:test'
import assert from 'node:assert/strict'
import { startOfCairoDay } from './cairoTime.js'

test('the Cairo day starts at Cairo midnight, not at the server midnight', () => {
  // 00:30 on 27 Dec 2026 in Cairo is 22:30 UTC on the 26th.
  const justAfterMidnight = new Date('2026-12-26T22:30:00.000Z')
  assert.equal(startOfCairoDay(justAfterMidnight).toISOString(), '2026-12-26T22:00:00.000Z')

  // The same instant on a UTC server would have started "today" six hours earlier
  // and counted the previous evening in the totals.
  assert.notEqual(startOfCairoDay(justAfterMidnight).toISOString(), '2026-12-26T00:00:00.000Z')
})

test('the boundary follows Egypt summer time', () => {
  // July 2026: Cairo is UTC+3, so 00:30 local is 21:30 UTC the day before.
  const summer = new Date('2026-07-14T21:30:00.000Z')
  assert.equal(startOfCairoDay(summer).toISOString(), '2026-07-14T21:00:00.000Z')
})

test('midday stays inside the same Cairo day', () => {
  const midday = new Date('2026-12-27T10:00:00.000Z') // 12:00 in Cairo
  assert.equal(startOfCairoDay(midday).toISOString(), '2026-12-26T22:00:00.000Z')
})
