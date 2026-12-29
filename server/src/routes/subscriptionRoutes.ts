import { Router, Request, Response } from 'express'
import { db } from '../db.js'
import { requireMerchant } from '../middleware/requireMerchant.js'
import { sendInternalError } from '../lib/safeError.js'
import {
  createCustomerSubscriptionPlan,
  createCustomerSubscription,
  createOneTimeInvoice,
  generateInvoiceForSubscription,
  sendInvoiceReminder,
  getSubscriptionStats,
  hasMerchantInstaPay,
  validateSubscriptionReturnUrl,
} from '../services/subscriptionService.js'
import { enqueueSubscriptionWebhookOutbox, extractPublicMetadata } from '../services/settlementService.js'
import { toEgpCents } from '../lib/money.js'
import { normalizeEgyptMobile } from '../lib/egyptMobile.js'
import { runSubscriptionSchedulerCycle } from '../workers/subscriptionSchedulerWorker.js'

export const subscriptionRouter = Router()

subscriptionRouter.use(requireMerchant)

// ─── Stats ──────────────────────────────────────────────────────────

subscriptionRouter.get('/stats', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const stats = await getSubscriptionStats(client.id)
    return res.json({ ok: true, stats })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to fetch subscription statistics')
  }
})

// ─── Plans ──────────────────────────────────────────────────────────

subscriptionRouter.get('/plans', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const plans = await db.customerSubscriptionPlan.findMany({
      where: { clientId: client.id },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: {
          select: { subscriptions: true },
        },
      },
    })
    return res.json({ ok: true, plans })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to fetch subscription plans')
  }
})

subscriptionRouter.post('/plans', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const { name, description, amountEgp, billingInterval, intervalDays } = req.body || {}

    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ ok: false, error: 'Plan name is required' })
    }

    const plan = await createCustomerSubscriptionPlan(client.id, {
      name,
      description,
      amountEgp,
      billingInterval,
      intervalDays,
    })

    return res.status(201).json({ ok: true, plan })
  } catch (err: any) {
    return res.status(400).json({ ok: false, error: err.message || 'Failed to create plan' })
  }
})

subscriptionRouter.put('/plans/:id', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)
    const { name, description, isActive } = req.body || {}

    const existing = await db.customerSubscriptionPlan.findFirst({
      where: { id, clientId: client.id },
    })
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Plan not found' })
    }

    const updated = await db.customerSubscriptionPlan.update({
      where: { id },
      data: {
        name: typeof name === 'string' && name.trim() ? name.trim() : existing.name,
        description: description !== undefined ? (description ? String(description).trim() : null) : existing.description,
        isActive: typeof isActive === 'boolean' ? isActive : existing.isActive,
      },
    })

    return res.json({ ok: true, plan: updated })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to update subscription plan')
  }
})

subscriptionRouter.delete('/plans/:id', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)
    const permanent = String(req.query.permanent || '').toLowerCase() === 'true'

    const existing = await db.customerSubscriptionPlan.findFirst({
      where: { id, clientId: client.id },
    })
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Plan not found' })
    }

    if (permanent) {
      await db.customerSubscriptionPlan.delete({
        where: { id },
      })
      return res.json({ ok: true, deleted: true, id })
    }

    // Soft delete: set isActive to false
    await db.customerSubscriptionPlan.update({
      where: { id },
      data: { isActive: false },
    })

    return res.json({ ok: true, message: 'Plan deactivated successfully' })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to deactivate plan')
  }
})

// ─── Subscriptions ──────────────────────────────────────────────────

subscriptionRouter.get('/', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined
    const page = Math.max(1, Number(req.query.page) || 1)
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20))
    const skip = (page - 1) * limit

    const where: any = { clientId: client.id }
    if (status && status !== 'ALL') {
      where.status = status
    }
    if (search) {
      where.OR = [
        { customerName: { contains: search, mode: 'insensitive' } },
        { customerEmail: { contains: search, mode: 'insensitive' } },
        { senderHandle: { contains: search, mode: 'insensitive' } },
      ]
    }

    const [total, subscriptions] = await Promise.all([
      db.customerSubscription.count({ where }),
      db.customerSubscription.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          plan: true,
          _count: { select: { invoices: true } },
          invoices: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              invoiceNumber: true,
              status: true,
              sessionId: true,
              checkoutUrl: true,
              amountEgp: true,
              dueDate: true,
              paidAt: true,
              transaction: { select: { paymentMethod: true, allowPaymentChoice: true, sessionId: true } },
            },
          },
        },
      }),
    ])

    return res.json({
      ok: true,
      subscriptions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to list subscriptions')
  }
})

subscriptionRouter.post('/', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const result = await createCustomerSubscription(client.id, req.body || {})
    return res.status(201).json({ ok: true, ...result })
  } catch (err: any) {
    return res.status(400).json({ ok: false, error: err.message || 'Failed to create subscription' })
  }
})

subscriptionRouter.post('/bulk', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const rawIds = req.body?.ids
    const action = String(req.body?.action || '').trim().toUpperCase()
    const allowedActions = ['PAUSE', 'RESUME', 'CANCEL', 'DELETE', 'MARK_PAID', 'MARK_UNPAID']
    if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > 100 || !rawIds.every((id) => typeof id === 'string' && id.trim())) {
      return res.status(400).json({ ok: false, error: 'Provide 1 to 100 subscriber IDs.' })
    }
    if (!allowedActions.includes(action)) {
      return res.status(400).json({ ok: false, error: 'Invalid bulk action.' })
    }

    const ids = Array.from(new Set(rawIds.map((id) => String(id).trim())))
    const now = new Date()
    let affected = 0

    if (action === 'PAUSE') {
      const r = await db.customerSubscription.updateMany({
        where: { id: { in: ids }, clientId: client.id },
        data: { status: 'PAUSED' },
      })
      affected = r.count
    } else if (action === 'RESUME') {
      const r = await db.customerSubscription.updateMany({
        where: { id: { in: ids }, clientId: client.id },
        data: { status: 'ACTIVE', canceledAt: null },
      })
      affected = r.count
    } else if (action === 'CANCEL') {
      const r = await db.customerSubscription.updateMany({
        where: { id: { in: ids }, clientId: client.id },
        data: { status: 'CANCELLED', canceledAt: now },
      })
      affected = r.count
    } else if (action === 'DELETE') {
      affected = await db.$transaction(async (tx) => {
        const subs = await tx.customerSubscription.findMany({
          where: { id: { in: ids }, clientId: client.id },
          select: { id: true },
        })
        const ownedIds = subs.map((s) => s.id)
        if (ownedIds.length === 0) return 0
        const invs = await tx.customerInvoice.findMany({
          where: { subscriptionId: { in: ownedIds }, clientId: client.id },
          select: { transactionId: true },
        })
        const txIds = invs.map((i) => i.transactionId).filter((v): v is string => Boolean(v))
        if (txIds.length > 0) {
          await tx.transaction.updateMany({
            where: { id: { in: txIds }, clientId: client.id, status: 'PENDING' },
            data: { status: 'REJECTED' },
          })
        }
        await tx.customerInvoice.deleteMany({
          where: { subscriptionId: { in: ownedIds }, clientId: client.id },
        })
        const deleted = await tx.customerSubscription.deleteMany({
          where: { id: { in: ownedIds }, clientId: client.id },
        })
        return deleted.count
      })
    } else {
      const subs = await db.customerSubscription.findMany({
        where: { id: { in: ids }, clientId: client.id },
        include: {
          invoices: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      })
      for (const sub of subs) {
        const inv = sub.invoices?.[0]
        if (!inv) continue
        if (action === 'MARK_PAID' && inv.status !== 'PAID') {
          await db.$transaction(async (tx) => {
            await tx.customerInvoice.update({
              where: { id: inv.id },
              data: { status: 'PAID', paidAt: now },
            })
            if (inv.transactionId) {
              await tx.transaction.updateMany({
                where: { id: inv.transactionId, clientId: client.id, status: { in: ['PENDING', 'REJECTED'] } },
                data: {
                  status: 'CONFIRMED',
                  detectedAt: now,
                  detectedAmountEgp: inv.amountEgp,
                  detectedAmountCents: inv.amountCents,
                  detectedRef: 'MERCHANT_MANUAL_INVOICE_PAID',
                },
              })
            }
            await tx.customerSubscription.updateMany({
              where: { id: sub.id, clientId: client.id, status: 'PAST_DUE' },
              data: { status: 'ACTIVE' },
            })
            await enqueueSubscriptionWebhookOutbox(tx, client, 'subscription.invoice_paid', {
              invoiceId: inv.id,
              invoiceNumber: inv.invoiceNumber,
              subscriptionId: sub.id,
              customerName: inv.customerName,
              customerEmail: inv.customerEmail,
              amountEgp: inv.amountEgp,
              paidAt: now.toISOString(),
              transactionId: inv.transactionId,
              sessionId: inv.sessionId,
              paymentMethod: (inv as any).transaction?.paymentMethod ?? null,
              billingPeriodStart: inv.billingPeriodStart?.toISOString?.() ?? null,
              billingPeriodEnd: inv.billingPeriodEnd?.toISOString?.() ?? null,
              nextBillingAt: sub.nextBillingAt?.toISOString?.() ?? null,
              manual: true,
              metadata: extractPublicMetadata(sub.metadata ?? inv.metadata),
            }).catch(() => {})
          })
          affected++
        } else if (action === 'MARK_UNPAID' && inv.status !== 'PENDING') {
          await db.$transaction(async (tx) => {
            await tx.customerInvoice.update({
              where: { id: inv.id },
              data: { status: 'PENDING', paidAt: null },
            })
            if (inv.transactionId) {
              await tx.transaction.updateMany({
                where: {
                  id: inv.transactionId,
                  clientId: client.id,
                  OR: [
                    { detectedRef: 'MERCHANT_MANUAL_INVOICE_PAID' },
                    { status: 'REJECTED' },
                  ],
                },
                data: {
                  status: 'PENDING',
                  detectedAt: null,
                  detectedAmountEgp: null,
                  detectedAmountCents: null,
                  detectedRef: null,
                },
              })
            }
          })
          affected++
        }
      }
    }

    return res.json({ ok: true, affected })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to run bulk subscriber action')
  }
})

subscriptionRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)

    const subscription = await db.customerSubscription.findFirst({
      where: { id, clientId: client.id },
      include: {
        plan: true,
        invoices: {
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: {
            transaction: { select: { paymentMethod: true, allowPaymentChoice: true, sessionId: true } },
          },
        },
      },
    })

    if (!subscription) {
      return res.status(404).json({ ok: false, error: 'Subscription not found' })
    }

    return res.json({ ok: true, subscription })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to fetch subscription')
  }
})

subscriptionRouter.patch('/:id', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)
    const existing = await db.customerSubscription.findFirst({
      where: { id, clientId: client.id },
    })
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Subscription not found' })
    }

    const body = req.body || {}
    const updateData: any = {}

    if (body.customerName !== undefined) {
      const cleanName = String(body.customerName || '').trim()
      if (!cleanName) return res.status(400).json({ ok: false, error: 'Customer name is required' })
      updateData.customerName = cleanName
    }
    if (body.customerEmail !== undefined) {
      const cleanEmail = String(body.customerEmail || '').toLowerCase().trim()
      if (!cleanEmail || !cleanEmail.includes('@')) return res.status(400).json({ ok: false, error: 'Valid customer email is required' })
      updateData.customerEmail = cleanEmail
    }
    if (body.customerPhone !== undefined) {
      const cleanPhone = body.customerPhone ? String(body.customerPhone).trim() : ''
      updateData.customerPhone = cleanPhone || null
    }
    if (body.senderHandle !== undefined) {
      updateData.senderHandle = body.senderHandle ? String(body.senderHandle).trim() : null
    }
    if (body.description !== undefined) {
      updateData.description = body.description ? String(body.description).trim() : null
    }
    if (body.amountEgp !== undefined) {
      const cleanAmount = Math.round(Number(body.amountEgp) * 100) / 100
      if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
        return res.status(400).json({ ok: false, error: 'Amount must be a positive number of EGP' })
      }
      updateData.amountEgp = cleanAmount
      updateData.amountCents = toEgpCents(cleanAmount)
    }
    if (body.billingInterval !== undefined) {
      const interval = String(body.billingInterval || '').toUpperCase()
      if (!['MONTHLY', 'WEEKLY', 'DAILY', 'YEARLY', 'CUSTOM_DAYS'].includes(interval)) {
        return res.status(400).json({ ok: false, error: 'Invalid billing interval' })
      }
      updateData.billingInterval = interval
    }
    if (body.intervalDays !== undefined) {
      const days = Math.trunc(Number(body.intervalDays))
      if (!Number.isFinite(days) || days < 1 || days > 365) {
        return res.status(400).json({ ok: false, error: 'Interval days must be between 1 and 365' })
      }
      updateData.intervalDays = days
    }
    if (body.reminderDaysBefore !== undefined) {
      const days = Math.trunc(Number(body.reminderDaysBefore))
      if (!Number.isFinite(days) || days < 0 || days > 30) {
        return res.status(400).json({ ok: false, error: 'Reminder days must be between 0 and 30' })
      }
      updateData.reminderDaysBefore = days
    }
    const existingMeta = existing.metadata && typeof existing.metadata === 'object' ? { ...(existing.metadata as Record<string, unknown>) } : {}
    let metadataChanged = false

    if (body.returnUrl !== undefined) {
      try {
        const validReturnUrl = validateSubscriptionReturnUrl(body.returnUrl)
        if (validReturnUrl) existingMeta.returnUrl = validReturnUrl
        else delete existingMeta.returnUrl
        metadataChanged = true
      } catch (err: any) {
        return res.status(400).json({ ok: false, error: err.message })
      }
    }

    if (body.vodafoneCashWallet !== undefined) {
      const rawWallet = body.vodafoneCashWallet ? String(body.vodafoneCashWallet).trim() : ''
      if (rawWallet) {
        const normalizedWallet = normalizeEgyptMobile(rawWallet)
        if (!normalizedWallet) {
          return res.status(400).json({ ok: false, error: 'Enter a valid Egyptian mobile number for the customer Vodafone Cash wallet.' })
        }
        existingMeta.vodafoneCashWallet = normalizedWallet
      } else {
        existingMeta.vodafoneCashWallet = null
      }
      metadataChanged = true
    }

    if (body.paymentMethod !== undefined) {
      const method = String(body.paymentMethod || '').trim().toUpperCase()
      if (!['CUSTOMER_CHOICE', 'INSTAPAY', 'VODAFONE_CASH'].includes(method)) {
        return res.status(400).json({ ok: false, error: 'Invalid payment method' })
      }
      const hasInstaPay = hasMerchantInstaPay(client)
      const hasVodafone = Boolean(client.vodafoneCashNumber && String(client.vodafoneCashNumber).trim())
      if (method === 'VODAFONE_CASH' && !hasVodafone) {
        return res.status(400).json({ ok: false, error: 'Configure your Vodafone Cash wallet in Settings first.' })
      }
      if (method === 'INSTAPAY' && !hasInstaPay) {
        return res.status(400).json({ ok: false, error: 'Configure your InstaPay payment link in Settings first.' })
      }
      if (method === 'CUSTOMER_CHOICE' && (!hasInstaPay || !hasVodafone)) {
        return res.status(400).json({ ok: false, error: 'Configure both InstaPay and Vodafone Cash in Settings to enable customer payment choice.' })
      }
      existingMeta.paymentMethod = method
      metadataChanged = true
    }

    if (metadataChanged) {
      updateData.metadata = existingMeta
    }

    const updated = await db.customerSubscription.update({
      where: { id },
      data: updateData,
      include: { plan: true, _count: { select: { invoices: true } } },
    })

    return res.json({ ok: true, subscription: updated })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to update subscription')
  }
})

subscriptionRouter.post('/:id/invoice', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)
    const existing = await db.customerSubscription.findFirst({
      where: { id, clientId: client.id },
    })
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Subscription not found' })
    }
    if (existing.status !== 'ACTIVE' && existing.status !== 'PAST_DUE') {
      return res.status(400).json({ ok: false, error: `Cannot generate invoice for ${existing.status} subscription` })
    }

    const result = await generateInvoiceForSubscription(existing.id, new Date(), {
      cycles: req.body?.cycles,
      returnUrl: req.body?.returnUrl,
    })
    return res.status(201).json({ ok: true, ...result })
  } catch (err: any) {
    return res.status(400).json({ ok: false, error: err.message || 'Failed to generate invoice' })
  }
})

subscriptionRouter.patch('/:id/pause', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)

    const existing = await db.customerSubscription.findFirst({
      where: { id, clientId: client.id },
    })
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Subscription not found' })
    }

    const updated = await db.customerSubscription.update({
      where: { id },
      data: { status: 'PAUSED' },
    })

    await enqueueSubscriptionWebhookOutbox(db, client, 'subscription.paused', {
      subscriptionId: updated.id,
      customerEmail: updated.customerEmail,
      status: updated.status,
      metadata: extractPublicMetadata(updated.metadata),
    }).catch(() => {})

    return res.json({ ok: true, subscription: updated })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to pause subscription')
  }
})

subscriptionRouter.patch('/:id/resume', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)

    const existing = await db.customerSubscription.findFirst({
      where: { id, clientId: client.id },
    })
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Subscription not found' })
    }

    const updated = await db.customerSubscription.update({
      where: { id },
      data: { status: 'ACTIVE', canceledAt: null },
    })

    await enqueueSubscriptionWebhookOutbox(db, client, 'subscription.resumed', {
      subscriptionId: updated.id,
      customerEmail: updated.customerEmail,
      status: updated.status,
      metadata: extractPublicMetadata(updated.metadata),
    }).catch(() => {})

    return res.json({ ok: true, subscription: updated })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to resume subscription')
  }
})

subscriptionRouter.delete('/:id', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)
    const permanent = String(req.query.permanent || '').toLowerCase() === 'true'

    const existing = await db.customerSubscription.findFirst({
      where: { id, clientId: client.id },
    })
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Subscription not found' })
    }

    if (permanent) {
      await db.$transaction(async (tx) => {
        const invoices = await tx.customerInvoice.findMany({
          where: { subscriptionId: id, clientId: client.id },
          select: { transactionId: true },
        })
        const txIds = invoices.map((i) => i.transactionId).filter((v): v is string => Boolean(v))
        if (txIds.length > 0) {
          await tx.transaction.updateMany({
            where: { id: { in: txIds }, clientId: client.id, status: 'PENDING' },
            data: { status: 'REJECTED' },
          })
        }
        await tx.customerInvoice.deleteMany({
          where: { subscriptionId: id, clientId: client.id },
        })
        await tx.customerSubscription.delete({
          where: { id },
        })
      })
      return res.json({ ok: true, deleted: true, id })
    }

    const updated = await db.customerSubscription.update({
      where: { id },
      data: { status: 'CANCELLED', canceledAt: new Date() },
    })

    await enqueueSubscriptionWebhookOutbox(db, client, 'subscription.cancelled', {
      subscriptionId: updated.id,
      customerEmail: updated.customerEmail,
      status: updated.status,
      canceledAt: updated.canceledAt?.toISOString?.() ?? null,
      metadata: extractPublicMetadata(updated.metadata),
    }).catch(() => {})

    return res.json({ ok: true, subscription: updated })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to cancel subscription')
  }
})

// ─── Invoices ───────────────────────────────────────────────────────

subscriptionRouter.get('/invoices/list', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined
    const subscriptionId = typeof req.query.subscriptionId === 'string' ? req.query.subscriptionId : undefined
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined
    const page = Math.max(1, Number(req.query.page) || 1)
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20))
    const skip = (page - 1) * limit

    const where: any = { clientId: client.id }
    if (status && status !== 'ALL') {
      where.status = status
    }
    if (subscriptionId) {
      where.subscriptionId = subscriptionId
    }
    if (search) {
      where.OR = [
        { invoiceNumber: { contains: search, mode: 'insensitive' } },
        { customerName: { contains: search, mode: 'insensitive' } },
        { customerEmail: { contains: search, mode: 'insensitive' } },
      ]
    }

    const [total, invoices] = await Promise.all([
      db.customerInvoice.count({ where }),
      db.customerInvoice.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          subscription: true,
          transaction: true,
        },
      }),
    ])

    return res.json({
      ok: true,
      invoices,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to list customer invoices')
  }
})

subscriptionRouter.post('/invoices/one-time', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const result = await createOneTimeInvoice(client.id, req.body || {})
    return res.status(201).json({ ok: true, ...result })
  } catch (err: any) {
    return res.status(400).json({ ok: false, error: err.message || 'Failed to create one-time invoice' })
  }
})

subscriptionRouter.post('/invoices/bulk', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const rawIds = req.body?.ids
    const action = String(req.body?.action || '').trim().toUpperCase()
    const allowedActions = ['MARK_PAID', 'MARK_UNPAID', 'CANCEL', 'DELETE']
    if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > 100 || !rawIds.every((id) => typeof id === 'string' && id.trim())) {
      return res.status(400).json({ ok: false, error: 'Provide 1 to 100 invoice IDs.' })
    }
    if (!allowedActions.includes(action)) {
      return res.status(400).json({ ok: false, error: 'Invalid bulk action.' })
    }

    const ids = Array.from(new Set(rawIds.map((id) => String(id).trim())))
    const invoices = await db.customerInvoice.findMany({
      where: { id: { in: ids }, clientId: client.id },
    })
    const now = new Date()
    let affected = 0

    for (const inv of invoices) {
      if (action === 'MARK_PAID' && inv.status !== 'PAID') {
        await db.$transaction(async (tx) => {
          const updatedInv = await tx.customerInvoice.update({
            where: { id: inv.id },
            data: { status: 'PAID', paidAt: now },
            include: { subscription: true, transaction: true },
          })
          if (inv.transactionId) {
            await tx.transaction.updateMany({
              where: { id: inv.transactionId, clientId: client.id, status: { in: ['PENDING', 'REJECTED'] } },
              data: {
                status: 'CONFIRMED',
                detectedAt: now,
                detectedAmountEgp: inv.amountEgp,
                detectedAmountCents: inv.amountCents,
                detectedRef: 'MERCHANT_MANUAL_INVOICE_PAID',
              },
            })
          }
          if (inv.subscriptionId) {
            await tx.customerSubscription.updateMany({
              where: { id: inv.subscriptionId, clientId: client.id, status: 'PAST_DUE' },
              data: { status: 'ACTIVE' },
            })
          }
          await enqueueSubscriptionWebhookOutbox(tx, client, 'subscription.invoice_paid', {
            invoiceId: inv.id,
            invoiceNumber: inv.invoiceNumber,
            subscriptionId: inv.subscriptionId,
            customerName: inv.customerName,
            customerEmail: inv.customerEmail,
            amountEgp: inv.amountEgp,
            paidAt: now.toISOString(),
            transactionId: inv.transactionId,
            sessionId: inv.sessionId,
            paymentMethod: (updatedInv as any)?.transaction?.paymentMethod ?? null,
            billingPeriodStart: inv.billingPeriodStart?.toISOString?.() ?? null,
            billingPeriodEnd: inv.billingPeriodEnd?.toISOString?.() ?? null,
            nextBillingAt: (updatedInv as any)?.subscription?.nextBillingAt?.toISOString?.() ?? null,
            manual: true,
            metadata: extractPublicMetadata((updatedInv as any)?.subscription?.metadata ?? inv.metadata),
          }).catch(() => {})
        })
        affected++
      } else if (action === 'MARK_UNPAID' && inv.status !== 'PENDING') {
        await db.$transaction(async (tx) => {
          await tx.customerInvoice.update({
            where: { id: inv.id },
            data: { status: 'PENDING', paidAt: null },
          })
          if (inv.transactionId) {
            await tx.transaction.updateMany({
              where: {
                id: inv.transactionId,
                clientId: client.id,
                OR: [
                  { detectedRef: 'MERCHANT_MANUAL_INVOICE_PAID' },
                  { status: 'REJECTED' },
                ],
              },
              data: {
                status: 'PENDING',
                detectedAt: null,
                detectedAmountEgp: null,
                detectedAmountCents: null,
                detectedRef: null,
              },
            })
          }
        })
        affected++
      } else if (action === 'CANCEL' && (inv.status === 'PENDING' || inv.status === 'OVERDUE')) {
        await db.$transaction(async (tx) => {
          await tx.customerInvoice.update({
            where: { id: inv.id },
            data: { status: 'CANCELLED' },
          })
          if (inv.transactionId) {
            await tx.transaction.updateMany({
              where: { id: inv.transactionId, clientId: client.id, status: 'PENDING' },
              data: { status: 'REJECTED' },
            })
          }
        })
        affected++
      } else if (action === 'DELETE') {
        await db.$transaction(async (tx) => {
          if (inv.transactionId) {
            await tx.transaction.updateMany({
              where: { id: inv.transactionId, clientId: client.id, status: 'PENDING' },
              data: { status: 'REJECTED' },
            })
          }
          await tx.customerInvoice.delete({
            where: { id: inv.id },
          })
        })
        affected++
      }
    }

    return res.json({ ok: true, affected })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to run bulk invoice action')
  }
})

subscriptionRouter.get('/invoices/:id', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)

    const invoice = await db.customerInvoice.findFirst({
      where: { id, clientId: client.id },
      include: {
        subscription: true,
        transaction: true,
      },
    })

    if (!invoice) {
      return res.status(404).json({ ok: false, error: 'Invoice not found' })
    }

    return res.json({ ok: true, invoice })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to fetch invoice')
  }
})

subscriptionRouter.post('/invoices/:id/mark-paid', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)
    const invoice = await db.customerInvoice.findFirst({
      where: { id, clientId: client.id },
    })
    if (!invoice) {
      return res.status(404).json({ ok: false, error: 'Invoice not found' })
    }
    if (invoice.status === 'PAID') {
      return res.status(400).json({ ok: false, error: 'Invoice is already paid' })
    }

    const now = new Date()
    const updated = await db.$transaction(async (tx) => {
      const inv = await tx.customerInvoice.update({
        where: { id: invoice.id },
        data: { status: 'PAID', paidAt: now },
        include: { subscription: true, transaction: true },
      })
      if (invoice.transactionId) {
        await tx.transaction.updateMany({
          where: { id: invoice.transactionId, clientId: client.id, status: { in: ['PENDING', 'REJECTED'] } },
          data: {
            status: 'CONFIRMED',
            detectedAt: now,
            detectedAmountEgp: invoice.amountEgp,
            detectedAmountCents: invoice.amountCents,
            detectedRef: 'MERCHANT_MANUAL_INVOICE_PAID',
          },
        })
      }
      if (invoice.subscriptionId) {
        await tx.customerSubscription.updateMany({
          where: { id: invoice.subscriptionId, clientId: client.id, status: 'PAST_DUE' },
          data: { status: 'ACTIVE' },
        })
      }
      await enqueueSubscriptionWebhookOutbox(tx, client, 'subscription.invoice_paid', {
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        subscriptionId: inv.subscriptionId,
        customerName: inv.customerName,
        customerEmail: inv.customerEmail,
        amountEgp: inv.amountEgp,
        paidAt: now.toISOString(),
        transactionId: inv.transactionId,
        sessionId: inv.sessionId,
        paymentMethod: (inv as any)?.transaction?.paymentMethod ?? null,
        billingPeriodStart: inv.billingPeriodStart?.toISOString?.() ?? null,
        billingPeriodEnd: inv.billingPeriodEnd?.toISOString?.() ?? null,
        nextBillingAt: (inv as any)?.subscription?.nextBillingAt?.toISOString?.() ?? null,
        manual: true,
        metadata: extractPublicMetadata((inv as any)?.subscription?.metadata ?? inv.metadata),
      }).catch(() => {})
      return inv
    })

    return res.json({ ok: true, invoice: updated })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to mark invoice as paid')
  }
})

subscriptionRouter.post('/invoices/:id/mark-unpaid', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)
    const invoice = await db.customerInvoice.findFirst({
      where: { id, clientId: client.id },
    })
    if (!invoice) {
      return res.status(404).json({ ok: false, error: 'Invoice not found' })
    }
    if (invoice.status === 'PENDING') {
      return res.status(400).json({ ok: false, error: 'Invoice is already unpaid (pending)' })
    }

    const updated = await db.$transaction(async (tx) => {
      const inv = await tx.customerInvoice.update({
        where: { id: invoice.id },
        data: { status: 'PENDING', paidAt: null },
        include: { subscription: true, transaction: true },
      })
      if (invoice.transactionId) {
        await tx.transaction.updateMany({
          where: {
            id: invoice.transactionId,
            clientId: client.id,
            OR: [
              { detectedRef: 'MERCHANT_MANUAL_INVOICE_PAID' },
              { status: 'REJECTED' },
            ],
          },
          data: {
            status: 'PENDING',
            detectedAt: null,
            detectedAmountEgp: null,
            detectedAmountCents: null,
            detectedRef: null,
          },
        })
      }
      return inv
    })

    return res.json({ ok: true, invoice: updated })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to mark invoice as unpaid')
  }
})

subscriptionRouter.delete('/invoices/:id', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)
    const invoice = await db.customerInvoice.findFirst({
      where: { id, clientId: client.id },
    })
    if (!invoice) {
      return res.status(404).json({ ok: false, error: 'Invoice not found' })
    }

    await db.$transaction(async (tx) => {
      if (invoice.transactionId) {
        await tx.transaction.updateMany({
          where: { id: invoice.transactionId, clientId: client.id, status: 'PENDING' },
          data: { status: 'REJECTED' },
        })
      }
      await tx.customerInvoice.delete({
        where: { id: invoice.id },
      })
    })

    return res.json({ ok: true, deleted: true, id })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to delete invoice')
  }
})

subscriptionRouter.post('/invoices/:id/cancel', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)
    const invoice = await db.customerInvoice.findFirst({
      where: { id, clientId: client.id },
    })
    if (!invoice) {
      return res.status(404).json({ ok: false, error: 'Invoice not found' })
    }
    if (invoice.status !== 'PENDING' && invoice.status !== 'OVERDUE') {
      return res.status(400).json({ ok: false, error: `Cannot cancel ${invoice.status} invoice` })
    }

    const updated = await db.$transaction(async (tx) => {
      const inv = await tx.customerInvoice.update({
        where: { id: invoice.id },
        data: { status: 'CANCELLED' },
        include: { subscription: true, transaction: true },
      })
      if (invoice.transactionId) {
        await tx.transaction.updateMany({
          where: { id: invoice.transactionId, clientId: client.id, status: 'PENDING' },
          data: { status: 'REJECTED' },
        })
      }
      return inv
    })

    return res.json({ ok: true, invoice: updated })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to cancel invoice')
  }
})

subscriptionRouter.post('/invoices/:id/resend', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)

    const invoice = await db.customerInvoice.findFirst({
      where: { id, clientId: client.id },
    })

    if (!invoice) {
      return res.status(404).json({ ok: false, error: 'Invoice not found' })
    }

    const sent = await sendInvoiceReminder(invoice.id)
    return res.json({ ok: true, sent })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to resend invoice reminder')
  }
})

// ─── Manual Scheduler Trigger ───────────────────────────────────────

subscriptionRouter.post('/run-cycle', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const result = await runSubscriptionSchedulerCycle(new Date(), client.id)
    if (result.skipped) {
      return res.status(409).json({ ok: false, error: result.reason })
    }
    return res.json({ ok: true, result })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to run subscription scheduler cycle')
  }
})

