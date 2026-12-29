import { Router, Request, Response } from 'express'
import { authenticateByApiKey } from '../services/authService.js'
import { db } from '../db.js'
import { sendInternalError } from '../lib/safeError.js'
import { toEgpCents } from '../lib/money.js'
import { normalizeEgyptMobile } from '../lib/egyptMobile.js'
import { resolveCheckoutUrl } from '../lib/platformPayment.js'
import { enqueueSubscriptionWebhookOutbox } from '../services/settlementService.js'
import {
  createCustomerSubscription,
  createCustomerSubscriptionPlan,
  createOneTimeInvoice,
  extractPublicMetadata,
  generateInvoiceForSubscription,
  getSubscriptionStats,
  hasMerchantInstaPay,
  sendInvoiceReminder,
  validateSubscriptionReturnUrl,
} from '../services/subscriptionService.js'

export const v1SubscriptionRouter = Router()

function withLiveCheckoutUrl<T extends { sessionId?: string | null; checkoutUrl?: string | null }>(inv: T): T {
  if (!inv) return inv
  return {
    ...inv,
    checkoutUrl: inv.sessionId ? resolveCheckoutUrl(inv.sessionId) : (inv.checkoutUrl ?? null),
  }
}

async function requireApiKey(req: Request, res: Response, next: () => void) {
  const authHeader = req.headers.authorization
  const bearerMatch = authHeader?.match(/^Bearer\s+([^\s]+)$/i)
  if (!bearerMatch) {
    return res.status(401).json({ ok: false, error: 'Missing Authorization header with API key' })
  }

  let client: Awaited<ReturnType<typeof authenticateByApiKey>>
  try {
    client = await authenticateByApiKey(bearerMatch[1])
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Authentication is temporarily unavailable')
  }
  if (!client) {
    return res.status(401).json({ ok: false, error: 'Invalid or deactivated API key' })
  }

  ;(req as any).client = client
  next()
}

v1SubscriptionRouter.use(requireApiKey)

// ─── Stats (MUST stay above /:id) ──────────────────────────────────

v1SubscriptionRouter.get('/stats', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const stats = await getSubscriptionStats(client.id)
    return res.json({ ok: true, stats })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to fetch subscription statistics')
  }
})

// ─── Plans (MUST stay above /:id) ──────────────────────────────────

v1SubscriptionRouter.get('/plans', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const includeInactive = String(req.query.includeInactive || '').toLowerCase() === 'true'
    const where: any = { clientId: client.id }
    if (!includeInactive) where.isActive = true

    const plans = await db.customerSubscriptionPlan.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { subscriptions: true } } },
    })
    return res.json({ ok: true, plans })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to fetch subscription plans')
  }
})

v1SubscriptionRouter.post('/plans', async (req: Request, res: Response) => {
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

v1SubscriptionRouter.patch('/plans/:id', async (req: Request, res: Response) => {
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

v1SubscriptionRouter.delete('/plans/:id', async (req: Request, res: Response) => {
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
      await db.customerSubscriptionPlan.delete({ where: { id } })
      return res.json({ ok: true, deleted: true, id })
    }

    const updated = await db.customerSubscriptionPlan.update({
      where: { id },
      data: { isActive: false },
    })
    return res.json({ ok: true, plan: updated })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to delete subscription plan')
  }
})

// ─── Invoices (MUST stay above /:id) ───────────────────────────────

v1SubscriptionRouter.get('/invoices', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined
    const subscriptionId = typeof req.query.subscriptionId === 'string' ? req.query.subscriptionId.trim() : undefined
    const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : undefined
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined
    const page = Math.max(1, Number(req.query.page) || 1)
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20))
    const skip = (page - 1) * limit

    const where: any = { clientId: client.id }
    if (status && status !== 'ALL') where.status = status
    if (subscriptionId) where.subscriptionId = subscriptionId
    if (email) where.customerEmail = { equals: email, mode: 'insensitive' }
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
        include: { subscription: true, transaction: true },
      }),
    ])

    return res.json({
      ok: true,
      invoices: invoices.map(withLiveCheckoutUrl),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to list invoices')
  }
})

v1SubscriptionRouter.post('/invoices', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const result = await createOneTimeInvoice(client.id, req.body || {})
    return res.status(201).json({
      ok: true,
      invoice: withLiveCheckoutUrl(result.invoice),
      transaction: result.transaction,
      checkoutUrl: result.checkoutUrl,
    })
  } catch (err: any) {
    return res.status(400).json({ ok: false, error: err.message || 'Failed to create one-time invoice' })
  }
})

v1SubscriptionRouter.get('/invoices/:id', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)

    const invoice = await db.customerInvoice.findFirst({
      where: { id, clientId: client.id },
      include: { subscription: true, transaction: true },
    })
    if (!invoice) {
      return res.status(404).json({ ok: false, error: 'Invoice not found' })
    }

    return res.json({ ok: true, invoice: withLiveCheckoutUrl(invoice) })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to fetch invoice')
  }
})

v1SubscriptionRouter.post('/invoices/:id/mark-paid', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const id = String(req.params.id)
    const invoice = await db.customerInvoice.findFirst({
      where: { id, clientId: client.id },
      include: { subscription: true },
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
        paymentMethod: (inv as any).transaction?.paymentMethod ?? null,
        billingPeriodStart: inv.billingPeriodStart?.toISOString?.() ?? null,
        billingPeriodEnd: inv.billingPeriodEnd?.toISOString?.() ?? null,
        nextBillingAt: (inv as any).subscription?.nextBillingAt?.toISOString?.() ?? null,
        manual: true,
        metadata: extractPublicMetadata((inv as any).subscription?.metadata ?? inv.metadata),
      })
      return inv
    })

    return res.json({ ok: true, invoice: withLiveCheckoutUrl(updated) })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to mark invoice as paid')
  }
})

v1SubscriptionRouter.post('/invoices/:id/mark-unpaid', async (req: Request, res: Response) => {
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

    return res.json({ ok: true, invoice: withLiveCheckoutUrl(updated) })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to mark invoice as unpaid')
  }
})

v1SubscriptionRouter.post('/invoices/:id/void', async (req: Request, res: Response) => {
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
      return res.status(400).json({ ok: false, error: `Cannot void ${invoice.status} invoice` })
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

    return res.json({ ok: true, invoice: withLiveCheckoutUrl(updated) })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to void invoice')
  }
})

v1SubscriptionRouter.post('/invoices/:id/resend', async (req: Request, res: Response) => {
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

v1SubscriptionRouter.delete('/invoices/:id', async (req: Request, res: Response) => {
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
      await tx.customerInvoice.delete({ where: { id: invoice.id } })
    })

    return res.json({ ok: true, deleted: true, id })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to delete invoice')
  }
})

// ─── Subscriptions ─────────────────────────────────────────────────

v1SubscriptionRouter.post('/', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const body = req.body || {}
    const idempotencyKey = req.get('Idempotency-Key') || body.idempotencyKey
    const generateFirstInvoiceNow =
      body.generateFirstInvoiceNow !== undefined
        ? Boolean(body.generateFirstInvoiceNow)
        : body.chargeNow !== undefined
          ? Boolean(body.chargeNow)
          : true

    const result = await createCustomerSubscription(client.id, {
      ...body,
      generateFirstInvoiceNow,
      idempotencyKey,
    })

    return res.status(201).json({
      ok: true,
      subscription: result.subscription,
      firstInvoice: result.firstInvoice
        ? {
            ...result.firstInvoice,
            invoice: withLiveCheckoutUrl(result.firstInvoice.invoice),
          }
        : null,
      checkoutUrl: result.firstInvoice?.checkoutUrl ?? null,
      ...(result.idempotentReplay ? { idempotentReplay: true } : {}),
    })
  } catch (err: any) {
    return res.status(400).json({ ok: false, error: err.message || 'Failed to create subscription' })
  }
})

v1SubscriptionRouter.get('/', async (req: Request, res: Response) => {
  try {
    const client = (req as any).client
    const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined
    const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : undefined
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20))
    const page = Math.max(1, Number(req.query.page) || 1)
    const skip = (page - 1) * limit

    const where: any = { clientId: client.id }
    if (status && status !== 'ALL') where.status = status
    if (email) where.customerEmail = { equals: email, mode: 'insensitive' }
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
          invoices: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: { transaction: { select: { paymentMethod: true, allowPaymentChoice: true, sessionId: true } } },
          },
        },
      }),
    ])

    return res.json({
      ok: true,
      subscriptions: subscriptions.map((sub: any) => ({
        ...sub,
        invoices: Array.isArray(sub.invoices) ? sub.invoices.map(withLiveCheckoutUrl) : [],
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to list subscriptions')
  }
})

v1SubscriptionRouter.get('/:id', async (req: Request, res: Response) => {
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
          include: { transaction: { select: { paymentMethod: true, allowPaymentChoice: true, sessionId: true } } },
        },
      },
    })

    if (!subscription) {
      return res.status(404).json({ ok: false, error: 'Subscription not found' })
    }

    return res.json({
      ok: true,
      subscription: {
        ...subscription,
        invoices: Array.isArray((subscription as any).invoices)
          ? (subscription as any).invoices.map(withLiveCheckoutUrl)
          : [],
      },
    })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to fetch subscription')
  }
})

v1SubscriptionRouter.patch('/:id', async (req: Request, res: Response) => {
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

    const existingMeta = existing.metadata && typeof existing.metadata === 'object' && !Array.isArray(existing.metadata)
      ? { ...(existing.metadata as Record<string, unknown>) }
      : {}
    let metadataChanged = false

    if (body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)) {
      const publicIncoming = extractPublicMetadata(body.metadata)
      Object.assign(existingMeta, publicIncoming)
      metadataChanged = true
    }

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
      include: { plan: true },
    })

    return res.json({ ok: true, subscription: updated })
  } catch (err) {
    return sendInternalError(res, err, 'Failed to update subscription')
  }
})

v1SubscriptionRouter.post('/:id/invoices', async (req: Request, res: Response) => {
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
    return res.status(201).json({
      ok: true,
      invoice: withLiveCheckoutUrl(result.invoice),
      transaction: result.transaction,
      checkoutUrl: result.checkoutUrl,
    })
  } catch (err: any) {
    return res.status(400).json({ ok: false, error: err.message || 'Failed to generate invoice' })
  }
})

v1SubscriptionRouter.post('/:id/pause', async (req: Request, res: Response) => {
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

v1SubscriptionRouter.post('/:id/resume', async (req: Request, res: Response) => {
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

v1SubscriptionRouter.post('/:id/cancel', async (req: Request, res: Response) => {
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

v1SubscriptionRouter.delete('/:id', async (req: Request, res: Response) => {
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
        await tx.customerSubscription.delete({ where: { id } })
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
    return sendInternalError(res, err, 'Failed to delete subscription')
  }
})
