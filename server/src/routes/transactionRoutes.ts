import { Router, Request, Response } from 'express'
import { db } from '../db.js'
import { emitCheckoutUpdate } from '../services/notificationService.js'
import { requireMerchant } from '../middleware/requireMerchant.js'
import { canMerchantResolveTransaction } from '../policies/transactionPolicy.js'
import { confirmOrdinaryCheckout } from '../services/settlementService.js'
import { kickWebhookWorker } from '../workers/webhookRetryWorker.js'
import { sendInternalError } from '../lib/safeError.js'
import { expirePendingTransactions } from '../services/transactionExpiryService.js'

export const transactionRouter = Router()

// ─── List Transactions ──────────────────────────────────────────────

transactionRouter.get('/', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    await expirePendingTransactions(client.id)
    res.setHeader('Cache-Control', 'no-store')
    const { status, search, method, limit = '50', page = '1' } = req.query

    const take = Math.min(100, Math.max(1, Number(limit)))
    const skip = (Math.max(1, Number(page)) - 1) * take

    const where: any = { clientId: client.id }
    if (status && typeof status === 'string' && status !== 'all') {
      where.status = status.toUpperCase()
    }
    if (method === 'INSTAPAY' || method === 'VODAFONE_CASH') {
      where.paymentMethod = method
    }
    if (search && typeof search === 'string') {
      where.OR = [
        { senderHandle: { contains: search, mode: 'insensitive' } },
        { recipientHandle: { contains: search, mode: 'insensitive' } },
        { sessionId: { contains: search, mode: 'insensitive' } },
        { detectedRef: { contains: search, mode: 'insensitive' } },
      ]
    }

    const [transactions, total] = await Promise.all([
      db.transaction.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take,
        skip,
      }),
      db.transaction.count({ where }),
    ])

    return res.json({
      ok: true,
      transactions,
      pagination: {
        total,
        page: Number(page),
        limit: take,
        totalPages: Math.ceil(total / take),
      },
    })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Transactions Stats ─────────────────────────────────────────────

transactionRouter.get('/stats', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    await expirePendingTransactions(client.id)
    res.setHeader('Cache-Control', 'no-store')
    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

    const [todayTxs, sevenDaysTxs, pendingTxs, allTimeConfirmed, totalCheckoutsCount, reviewCasesCount] = await Promise.all([
      db.transaction.findMany({
        where: {
          clientId: client.id,
          status: 'CONFIRMED',
          createdAt: { gte: startOfToday },
        },
      }),
      db.transaction.findMany({
        where: {
          clientId: client.id,
          status: 'CONFIRMED',
          createdAt: { gte: sevenDaysAgo },
        },
      }),
      db.transaction.count({
        where: { clientId: client.id, status: 'PENDING', expiresAt: { gt: now } },
      }),
      db.transaction.aggregate({
        where: { clientId: client.id, status: 'CONFIRMED' },
        _sum: { amountEgp: true },
        _count: { _all: true },
      }),
      db.transaction.count({
        where: { clientId: client.id, purpose: 'CHECKOUT' },
      }),
      db.transaction.count({
        where: {
          clientId: client.id,
          purpose: 'CHECKOUT',
          subscriptionPlanName: null,
          status: {
            in: [
              'UNDERPAID',
              'OVERPAID',
              'EXPIRED_PAID',
              'LATE_PAYMENT',
              'HANDLE_MISMATCH',
              'DUPLICATE_SUSPECT',
              'HIGH_VALUE_REVIEW',
              'PENDING_VERIFICATION',
              'REVIEW',
            ],
          },
        },
      }),
    ])

    const todayTotal = todayTxs.reduce((sum, tx) => sum + tx.amountEgp, 0)
    const sevenDaysTotal = sevenDaysTxs.reduce((sum, tx) => sum + tx.amountEgp, 0)
    const allTimeConfirmedCount = allTimeConfirmed._count._all || 0
    const allTimeConfirmedTotal = allTimeConfirmed._sum.amountEgp || 0
    const conversionRate = totalCheckoutsCount > 0 ? (allTimeConfirmedCount / totalCheckoutsCount) * 100 : 100

    return res.json({
      ok: true,
      stats: {
        today: { count: todayTxs.length, totalEgp: todayTotal },
        sevenDays: { count: sevenDaysTxs.length, totalEgp: sevenDaysTotal },
        pending: { count: pendingTxs },
        quota: { count: client.txCount, limit: client.txLimit, plan: client.subscriptionPlan },
        allTime: { count: allTimeConfirmedCount, totalEgp: allTimeConfirmedTotal },
        conversion: { rate: Math.round(conversionRate * 10) / 10, totalSessions: totalCheckoutsCount },
        reviewQueue: { count: reviewCasesCount },
      },
    })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Review Queue (All Anomaly Cases & Mismatched Payments) ───────────

transactionRouter.get('/review-queue', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    await expirePendingTransactions(client.id)
    res.setHeader('Cache-Control', 'no-store')
    const mismatched = await db.mismatchedPayment.findMany({
      where: { clientId: client.id, status: 'UNMATCHED' },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })

    const reviewStatuses = [
      'UNDERPAID',
      'OVERPAID',
      'EXPIRED_PAID',
      'LATE_PAYMENT',
      'HANDLE_MISMATCH',
      'DUPLICATE_SUSPECT',
      'HIGH_VALUE_REVIEW',
      'REVIEW',
      'PENDING_VERIFICATION',
    ]

    const reviewTransactions = await db.transaction.findMany({
      where: {
        clientId: client.id,
        purpose: 'CHECKOUT',
        subscriptionPlanName: null,
        OR: [
          { status: { in: reviewStatuses } },
          { status: 'EXPIRED', detectedAmountEgp: { not: null } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    const underpaid = reviewTransactions.filter((t) => t.status === 'UNDERPAID')
    const expiredCheckouts = await db.transaction.findMany({
      where: { clientId: client.id, purpose: 'CHECKOUT', subscriptionPlanName: null, status: 'EXPIRED', detectedAmountEgp: null },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    const overpaid = reviewTransactions.filter((t) => t.status === 'OVERPAID')
    const latePayments = reviewTransactions.filter(
      (t) =>
        t.status === 'LATE_PAYMENT' ||
        t.status === 'EXPIRED_PAID' ||
        (t.status === 'EXPIRED' && t.detectedAmountEgp != null)
    )
    const handleMismatch = reviewTransactions.filter((t) => t.status === 'HANDLE_MISMATCH')
    const duplicateSuspect = reviewTransactions.filter((t) => t.status === 'DUPLICATE_SUSPECT')
    const highValueRisk = reviewTransactions.filter((t) => t.status === 'HIGH_VALUE_REVIEW' || t.status === 'REVIEW')

    return res.json({
      ok: true,
      reviewQueue: {
        expiredCheckouts,
        mismatched,
        underpaid,
        overpaid,
        latePayments,
        handleMismatch,
        duplicateSuspect,
        highValueRisk,
        pendingVerification: reviewTransactions.filter(t => t.status === 'PENDING_VERIFICATION'),
        allTransactions: reviewTransactions,
      },
    })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Export CSV ─────────────────────────────────────────────────────

// Helper to neutralize CSV Formula Injection (=, +, -, @, \t, \r)
function sanitizeCsvCell(value: string | number | null | undefined): string {
  if (value == null) return '""'
  const str = String(value).replace(/"/g, '""')
  if (/^[=+\-@\t\r]/.test(str)) {
    return `"'${str}"`
  }
  return `"${str}"`
}

transactionRouter.get('/export', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    await expirePendingTransactions(client.id)
    res.setHeader('Cache-Control', 'no-store')
    const transactions = await db.transaction.findMany({
      where: { clientId: client.id },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    })

    const headers = 'Session ID,Status,Amount EGP,Sender Handle,Recipient Handle,Reference,Created At,Payment Method\n'
    const rows = transactions
      .map(
        (t) =>
          `${sanitizeCsvCell(t.sessionId)},${sanitizeCsvCell(t.status)},${t.amountEgp},${sanitizeCsvCell(
            t.senderHandle
          )},${sanitizeCsvCell(t.recipientHandle)},${sanitizeCsvCell(t.detectedRef || '')},${sanitizeCsvCell(
            t.createdAt.toISOString()
          )},${sanitizeCsvCell(t.paymentMethod || 'INSTAPAY')}`
      )
      .join('\n')

    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="transactions_${client.slug}.csv"`)
    return res.send(headers + rows)
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Merchant Confirm / Resolve Transaction ─────────────────────────

transactionRouter.post('/:sessionId/confirm', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const sessionId = String(req.params.sessionId)
    const tx = await db.transaction.findFirst({
      where: { sessionId, clientId: client.id },
    })

    if (!tx) {
      return res.status(404).json({ ok: false, error: 'Transaction not found or not owned by you' })
    }

    if (tx.purpose !== 'CHECKOUT' || tx.subscriptionPlanName) {
      return res.status(403).json({
        ok: false,
        error: 'Subscription and bundle payments cannot be settled by a merchant session.',
      })
    }
    if (!canMerchantResolveTransaction(tx)) {
      return res.status(409).json({ ok: false, error: `Transaction in ${tx.status} is not eligible for manual review.` })
    }

    const settlement = await confirmOrdinaryCheckout({
      transactionId: tx.id,
      clientId: client.id,
      allowedStatuses: [tx.status],
      ...(tx.paymentMethod === 'VODAFONE_CASH' ? { paymentMethod: 'VODAFONE_CASH' as const } : {}),
      detectedAt: new Date(),
      detectedRef: tx.detectedRef || 'MERCHANT_MANUAL_CONFIRM',
      detectedAmountEgp: tx.detectedAmountEgp ?? tx.amountEgp,
      detectedAmountCents: tx.detectedAmountCents ?? tx.amountCents,
    })
    if (!settlement || !settlement.newlyConfirmed) {
      return res.status(409).json({ ok: false, error: 'Transaction state changed. Refresh and try again.' })
    }
    const updated = settlement.transaction
    void kickWebhookWorker()

    // Auto-resolve any corresponding mismatched payment record in review queue
    if (tx.detectedRef || tx.senderHandle) {
      await db.mismatchedPayment
        .updateMany({
          where: {
            clientId: client.id,
            status: 'UNMATCHED',
            paymentMethod: tx.paymentMethod,
            OR: [
              ...(tx.detectedRef ? [{ reference: tx.detectedRef }] : []),
              ...(tx.senderHandle ? [{ senderHandle: tx.senderHandle }] : []),
            ],
          },
          data: { status: 'RESOLVED' },
        })
        .catch(() => {})
    }

    // Emit live update to Customer Checkout Waiting Screen
    emitCheckoutUpdate({
      sessionId: updated.sessionId,
      status: 'CONFIRMED',
      amountEgp: updated.amountEgp,
      detectedAmountEgp: updated.detectedAmountEgp,
      senderHandle: updated.senderHandle,
      detectedRef: updated.detectedRef,
      detectedAt: updated.detectedAt?.toISOString() ?? null,
    })

    // Confirmation webhook is queued transactionally with the settlement.

    await db.auditLog.create({
      data: {
        action: 'MERCHANT_CONFIRM',
        details: `Merchant ${client.businessName} manually confirmed transaction ${sessionId} for ${tx.amountEgp} EGP`,
      },
    })

    return res.json({ ok: true, transaction: updated })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to manually confirm transaction')
  }
})

// ─── Dismiss Mismatched Review Item ─────────────────────────────────

transactionRouter.post('/review-queue/:id/dismiss', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const id = String(req.params.id)
    await db.mismatchedPayment.updateMany({
      where: { id, clientId: client.id },
      data: { status: 'RESOLVED' },
    })
    return res.json({ ok: true })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Reject / Cancel Review Transaction ─────────────────────────────

transactionRouter.post('/:sessionId/reject', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const sessionId = String(req.params.sessionId)
    const tx = await db.transaction.findFirst({
      where: { sessionId, clientId: client.id },
    })

    if (!tx) {
      return res.status(404).json({ ok: false, error: 'Transaction not found or not owned by you' })
    }

    if (tx.purpose !== 'CHECKOUT' || tx.subscriptionPlanName) {
      return res.status(403).json({
        ok: false,
        error: 'Subscription and bundle payments cannot be rejected by a merchant session.',
      })
    }
    if (!canMerchantResolveTransaction(tx)) {
      return res.status(409).json({ ok: false, error: `Transaction in ${tx.status} is not eligible for manual review.` })
    }

    const rejected = await db.transaction.updateMany({
      where: { id: tx.id, status: tx.status },
      data: {
        status: 'REJECTED',
      },
    })
    if (rejected.count !== 1) {
      return res.status(409).json({ ok: false, error: 'Transaction state changed. Refresh and try again.' })
    }
    const updated = await db.transaction.findUniqueOrThrow({ where: { id: tx.id } })

    await db.auditLog.create({
      data: {
        action: 'MERCHANT_REJECT',
        details: `Merchant ${client.businessName} rejected transaction ${sessionId}`,
      },
    })

    return res.json({ ok: true, transaction: updated })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})
