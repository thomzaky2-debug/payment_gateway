import { Router, Request, Response } from 'express'
import { db } from '../db.js'
import { emitCheckoutUpdate } from '../services/notificationService.js'
import { requireMerchant } from '../middleware/requireMerchant.js'
import { canMerchantResolveTransaction } from '../policies/transactionPolicy.js'
import { confirmOrdinaryCheckout } from '../services/settlementService.js'
import { kickWebhookWorker } from '../workers/webhookRetryWorker.js'
import { sendInternalError } from '../lib/safeError.js'
import { startOfCairoDay } from '../lib/cairoTime.js'
import { decideAmountDiscrepancy } from '../policies/amountPolicy.js'
import { toEgpCents } from '../lib/money.js'

export const transactionRouter = Router()

// ─── List Transactions ──────────────────────────────────────────────

transactionRouter.get('/', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    // Expiry runs in its own scheduled job. A read must not mutate: this route
    // used to flip overdue rows to EXPIRED, so the same GET returned different
    // data depending on when it ran.
    res.setHeader('Cache-Control', 'no-store')
    const { status, search, method, limit = '50', page = '1' } = req.query

    // A non-numeric ?limit=abc must not turn into NaN and return an empty page.
    const requestedLimit = Number(limit)
    const requestedPage = Number(page)
    const take = Math.min(100, Math.max(1, Number.isFinite(requestedLimit) ? requestedLimit : 50))
    const skip = (Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1) - 1) * take

    const where: any = { clientId: client.id }
    if (status && typeof status === 'string' && status.toLowerCase() !== 'all') {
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
    res.setHeader('Cache-Control', 'no-store')
    // "Today" is the merchant's day in Cairo, not the host's. The expiry sweep
    // that used to run here now belongs to transactionExpiryWorker only: a poll
    // every ten seconds must not write to the database.
    const now = new Date()
    const startOfToday = startOfCairoDay(now)
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

    const [todayAgg, sevenDaysAgg, pendingTxs, allTimeConfirmed, totalCheckoutsCount, reviewCasesCount] = await Promise.all([
      db.transaction.aggregate({
        where: { clientId: client.id, status: 'CONFIRMED', createdAt: { gte: startOfToday } },
        _sum: { amountEgp: true },
        _count: { _all: true },
      }),
      db.transaction.aggregate({
        where: { clientId: client.id, status: 'CONFIRMED', createdAt: { gte: sevenDaysAgo } },
        _sum: { amountEgp: true },
        _count: { _all: true },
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
              'REVIEW',
            ],
          },
        },
      }),
    ])

    const todayCount = todayAgg._count._all || 0
    const todayTotal = todayAgg._sum.amountEgp || 0
    const sevenDaysCount = sevenDaysAgg._count._all || 0
    const sevenDaysTotal = sevenDaysAgg._sum.amountEgp || 0
    const allTimeConfirmedCount = allTimeConfirmed._count._all || 0
    const allTimeConfirmedTotal = allTimeConfirmed._sum.amountEgp || 0
    const conversionRate = totalCheckoutsCount > 0 ? (allTimeConfirmedCount / totalCheckoutsCount) * 100 : 100

    return res.json({
      ok: true,
      stats: {
        today: { count: todayCount, totalEgp: todayTotal },
        sevenDays: { count: sevenDaysCount, totalEgp: sevenDaysTotal },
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
    res.setHeader('Cache-Control', 'no-store')
    // SENDER_MISMATCH is money that arrived from a payer the checkout did not
    // expect; it belongs in the same queue as an orphan so the merchant can see it.
    const mismatched = await db.mismatchedPayment.findMany({
      where: { clientId: client.id, status: { in: ['UNMATCHED', 'SENDER_MISMATCH'] } },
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

    // Open checkouts the merchant can attach an unmatched payment to.
    const openCheckouts = await db.transaction.findMany({
      where: {
        clientId: client.id,
        purpose: 'CHECKOUT',
        subscriptionPlanName: null,
        status: 'PENDING',
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        sessionId: true,
        amountEgp: true,
        senderHandle: true,
        paymentMethod: true,
        createdAt: true,
        expiresAt: true,
      },
    })

    return res.json({
      ok: true,
      reviewQueue: {
        expiredCheckouts,
        openCheckouts,
        mismatched,
        underpaid,
        overpaid,
        latePayments,
        handleMismatch,
        duplicateSuspect,
        highValueRisk,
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
    res.setHeader('Cache-Control', 'no-store')
    // Honour the same filters the list view uses, so the CSV matches what the
    // merchant is looking at instead of always dumping every transaction.
    const { status, search, method } = req.query
    const where: any = { clientId: client.id }
    if (status && typeof status === 'string' && status.toLowerCase() !== 'all') {
      where.status = status.toUpperCase()
    }
    if (typeof method === 'string') {
      const cleanMethod = method.toUpperCase()
      if (cleanMethod === 'INSTAPAY' || cleanMethod === 'VODAFONE_CASH') {
        where.paymentMethod = cleanMethod
      }
    }
    if (search && typeof search === 'string' && search.trim()) {
      const term = search.trim()
      where.OR = [
        { senderHandle: { contains: term, mode: 'insensitive' } },
        { recipientHandle: { contains: term, mode: 'insensitive' } },
        { sessionId: { contains: term, mode: 'insensitive' } },
        { detectedRef: { contains: term, mode: 'insensitive' } },
      ]
    }
    const EXPORT_LIMIT = 10000
    const [transactions, matching] = await Promise.all([
      db.transaction.findMany({ where, orderBy: { createdAt: 'desc' }, take: EXPORT_LIMIT }),
      db.transaction.count({ where }),
    ])
    // A truncated CSV that looks complete is worse than a labelled one.
    if (matching > EXPORT_LIMIT) {
      res.setHeader('X-Export-Truncated', 'true')
      res.setHeader('X-Export-Rows', String(EXPORT_LIMIT))
      res.setHeader('X-Export-Matching', String(matching))
    }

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

// ─── Attach an unmatched payment to a checkout ─────────────────────
//
// The merchant has the money in hand and knows which checkout it belongs to.
// Every guard below is re-checked here, at the moment of attaching, because the
// review queue may have been open for a while.

transactionRouter.post('/review-queue/:id/attach', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const paymentId = String(req.params.id)
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : ''
    if (!sessionId) {
      return res.status(400).json({ ok: false, error: 'Choose the checkout this payment belongs to.' })
    }

    const payment = await db.mismatchedPayment.findFirst({ where: { id: paymentId, clientId: client.id } })
    if (!payment) {
      return res.status(404).json({ ok: false, error: 'Unmatched payment not found.' })
    }
    if (payment.status !== 'UNMATCHED' && payment.status !== 'SENDER_MISMATCH') {
      return res.status(409).json({ ok: false, error: `This payment is already ${payment.status.toLowerCase()}.` })
    }

    const tx = await db.transaction.findFirst({ where: { sessionId, clientId: client.id } })
    if (!tx) {
      return res.status(404).json({ ok: false, error: 'That checkout does not belong to this merchant.' })
    }
    if (tx.purpose !== 'CHECKOUT' || tx.subscriptionPlanName) {
      return res.status(403).json({ ok: false, error: 'Only ordinary checkouts can take an attached payment.' })
    }
    if (tx.status !== 'PENDING' && tx.status !== 'EXPIRED') {
      return res.status(409).json({ ok: false, error: `Checkout is ${tx.status} and cannot take an attached payment.` })
    }

    const paymentMethod = payment.paymentMethod || 'INSTAPAY'
    const checkoutMethod = tx.paymentMethod || 'INSTAPAY'
    if (paymentMethod !== checkoutMethod) {
      return res.status(409).json({
        ok: false,
        error: `This payment arrived on ${paymentMethod.replace('_', ' ')}, but the checkout is set to ${checkoutMethod.replace('_', ' ')}.`,
      })
    }

    // Exact amount, or inside the merchant's own precision tolerance.
    const requestedCents = tx.amountCents ?? toEgpCents(tx.amountEgp)
    const receivedCents = payment.amountCents ?? toEgpCents(payment.amountEgp)
    const decision = decideAmountDiscrepancy(client, requestedCents, receivedCents)
    if (decision.outcome !== 'AUTO_ACCEPT') {
      return res.status(409).json({
        ok: false,
        code: decision.outcome,
        error:
          decision.outcome === 'UNDERPAID'
            ? `The payment is ${decision.shortageEgp.toFixed(2)} EGP short of the checkout amount.`
            : `The payment is ${decision.excessEgp.toFixed(2)} EGP over the checkout amount.`,
      })
    }

    // Atomically claim the payment before settling the checkout so two
    // concurrent attach requests cannot double-confirm two different checkouts.
    const claimed = await db.mismatchedPayment.updateMany({
      where: { id: payment.id, clientId: client.id, status: payment.status },
      data: { status: 'ATTACHING' },
    })
    if (claimed.count !== 1) {
      return res.status(409).json({ ok: false, error: 'This payment was already resolved or is being attached.' })
    }

    let settlement
    try {
      settlement = await confirmOrdinaryCheckout({
        transactionId: tx.id,
        clientId: client.id,
        allowedStatuses: [tx.status],
        ...(checkoutMethod === 'VODAFONE_CASH' ? { paymentMethod: 'VODAFONE_CASH' as const } : {}),
        senderHandle: payment.senderHandle,
        detectedRef: payment.reference || 'MERCHANT_ATTACHED_PAYMENT',
        detectedAt: new Date(),
        detectedAmountEgp: payment.amountEgp,
        detectedAmountCents: receivedCents,
      })
    } catch (err) {
      await db.mismatchedPayment
        .updateMany({
          where: { id: payment.id, clientId: client.id, status: 'ATTACHING' },
          data: { status: payment.status },
        })
        .catch(() => {})
      throw err
    }
    if (!settlement || !settlement.newlyConfirmed) {
      await db.mismatchedPayment
        .updateMany({
          where: { id: payment.id, clientId: client.id, status: 'ATTACHING' },
          data: { status: payment.status },
        })
        .catch(() => {})
      return res.status(409).json({ ok: false, error: 'The checkout state changed. Refresh and try again.' })
    }

    const updated = settlement.transaction
    void kickWebhookWorker()

    await db.mismatchedPayment.updateMany({
      where: { id: payment.id, clientId: client.id, status: 'ATTACHING' },
      data: { status: 'RESOLVED', resolvedSessionId: updated.sessionId, resolvedAt: new Date() },
    })

    emitCheckoutUpdate({
      sessionId: updated.sessionId,
      status: 'CONFIRMED',
      amountEgp: updated.amountEgp,
      detectedAmountEgp: updated.detectedAmountEgp,
      senderHandle: updated.senderHandle,
      detectedRef: updated.detectedRef,
      detectedAt: updated.detectedAt?.toISOString() ?? null,
    })

    await db.auditLog.create({
      data: {
        action: 'MERCHANT_ATTACH_PAYMENT',
        details: `Merchant ${client.businessName} attached unmatched payment ${payment.id} (${payment.amountEgp} EGP) to checkout ${updated.sessionId}`,
      },
    })

    return res.json({
      ok: true,
      transaction: updated,
      settledExpiredCheckout: tx.status === 'EXPIRED',
      detectedAmountEgp: payment.amountEgp,
    })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to attach the payment')
  }
})

// ─── Dismiss Mismatched Review Item ─────────────────────────────────

transactionRouter.post('/review-queue/:id/dismiss', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const id = String(req.params.id)
    const dismissed = await db.mismatchedPayment.updateMany({
      where: { id, clientId: client.id, status: { in: ['UNMATCHED', 'SENDER_MISMATCH'] } },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    })
    if (dismissed.count === 0) {
      return res.status(404).json({ ok: false, error: 'Unmatched payment not found.' })
    }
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

    emitCheckoutUpdate({
      sessionId: updated.sessionId,
      status: 'REJECTED',
      amountEgp: updated.amountEgp,
      detectedAmountEgp: updated.detectedAmountEgp,
      senderHandle: updated.senderHandle,
      detectedRef: updated.detectedRef,
      detectedAt: updated.detectedAt?.toISOString() ?? null,
    })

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
