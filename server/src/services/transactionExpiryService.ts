import { db } from '../db.js'

export const EXPIRE_OVERDUE_LOCK_KEY = 0x4e504558

/** Conditional updates never overwrite confirmations or manual-review outcomes. */
export async function expirePendingTransactions(clientId?: string, now = new Date(), transactionId?: string) {
  return db.transaction.updateMany({
    where: { status: 'PENDING', expiresAt: { lte: now }, ...(clientId ? { clientId } : {}), ...(transactionId ? { id: transactionId } : {}) },
    data: { status: 'EXPIRED' },
  })
}

/**
 * Scheduled global expiry guarded by a PostgreSQL transaction-scoped advisory
 * lock so concurrent API instances never race to expire the same rows.
 */
export async function expireOverdueWithAdvisoryLock(now = new Date()): Promise<{ acquired: boolean; count: number }> {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ acquired: boolean }>>`
      SELECT pg_try_advisory_xact_lock(${EXPIRE_OVERDUE_LOCK_KEY}) AS acquired
    `
    if (!rows[0]?.acquired) {
      return { acquired: false, count: 0 }
    }
    const result = await tx.transaction.updateMany({
      where: { status: 'PENDING', expiresAt: { lte: now } },
      data: { status: 'EXPIRED' },
    })
    return { acquired: true, count: result.count }
  })
}
