import assert from 'node:assert/strict'
import test from 'node:test'
import { db } from '../db.js'
import { expireOverdueWithAdvisoryLock, expirePendingTransactions } from './transactionExpiryService.js'
import { getCheckoutSession } from './checkoutService.js'

test('expiry is merchant-scoped and only changes overdue PENDING rows', async (t) => {
  const original = db.transaction.updateMany
  t.after(() => { ;(db.transaction as any).updateMany = original })
  const now = new Date('2026-10-27T20:00:00Z')
  ;(db.transaction as any).updateMany = async (query: any) => {
    assert.deepEqual(query, {
      where: { clientId: 'merchant', status: 'PENDING', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    })
    return { count: 6 }
  }
  assert.equal((await expirePendingTransactions('merchant', now)).count, 6)
})

test('an expired checkout read reports EXPIRED without mutating the database', async (t) => {
  const find = db.transaction.findUnique
  const update = db.transaction.updateMany
  t.after(() => { ;(db.transaction as any).findUnique = find; (db.transaction as any).updateMany = update })
  const status = 'PENDING'
  ;(db.transaction as any).findUnique = async () => ({ id: 'checkout', sessionId: 'session', clientId: 'merchant', status, expiresAt: new Date(0), client: { businessName: 'Merchant' } })
  ;(db.transaction as any).updateMany = async () => {
    throw new Error('getCheckoutSession must not mutate rows on read')
  }
  assert.equal((await getCheckoutSession('session'))?.status, 'EXPIRED')
  assert.equal(status, 'PENDING')
})

test('a confirmation winning the race is returned instead of a synthetic EXPIRED status', async (t) => {
  const find = db.transaction.findUnique
  const update = db.transaction.updateMany
  t.after(() => { ;(db.transaction as any).findUnique = find; (db.transaction as any).updateMany = update })
  let reads = 0
  ;(db.transaction as any).findUnique = async () => ({ id: 'checkout', sessionId: 'session', clientId: 'merchant', status: ++reads === 1 ? 'PENDING' : 'CONFIRMED', expiresAt: new Date(0), client: { businessName: 'Merchant' } })
  ;(db.transaction as any).updateMany = async () => {
    throw new Error('getCheckoutSession must not mutate rows on read')
  }
  assert.equal((await getCheckoutSession('session'))?.status, 'CONFIRMED')
})

test('expireOverdueWithAdvisoryLock updates overdue PENDING rows when lock is acquired', async (t) => {
  const originalTransaction = db.$transaction
  t.after(() => { ;(db as any).$transaction = originalTransaction })
  const now = new Date('2026-12-27T20:00:00Z')
  let capturedWhere: any = null
  ;(db as any).$transaction = async (fn: any) =>
    fn({
      $queryRaw: async () => [{ acquired: true }],
      transaction: {
        updateMany: async (query: any) => {
          capturedWhere = query
          return { count: 4 }
        },
      },
    })
  const result = await expireOverdueWithAdvisoryLock(now)
  assert.deepEqual(result, { acquired: true, count: 4 })
  assert.deepEqual(capturedWhere, {
    where: { status: 'PENDING', expiresAt: { lte: now } },
    data: { status: 'EXPIRED' },
  })
})

test('expireOverdueWithAdvisoryLock skips expiry when lock is held elsewhere', async (t) => {
  const originalTransaction = db.$transaction
  t.after(() => { ;(db as any).$transaction = originalTransaction })
  let updateCalled = false
  ;(db as any).$transaction = async (fn: any) =>
    fn({
      $queryRaw: async () => [{ acquired: false }],
      transaction: {
        updateMany: async () => {
          updateCalled = true
          return { count: 99 }
        },
      },
    })
  const result = await expireOverdueWithAdvisoryLock(new Date())
  assert.deepEqual(result, { acquired: false, count: 0 })
  assert.equal(updateCalled, false)
})
