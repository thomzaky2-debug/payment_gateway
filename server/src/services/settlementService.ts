import { db } from '../db.js'
import type { Transaction } from '@prisma/client'
import crypto from 'crypto'

export interface ConfirmOrdinaryCheckoutInput {
  transactionId: string
  clientId: string
  allowedStatuses: string[]
  paymentMethod?: 'INSTAPAY' | 'VODAFONE_CASH'
  incomingEventId?: string
  senderHandle?: string
  detectedRef?: string | null
  detectedAt?: Date
  detectedAmountEgp?: number | null
  detectedAmountCents?: number | null
}

export interface OrdinaryCheckoutSettlement {
  transaction: Transaction
  newlyConfirmed: boolean
}

/**
 * Transactional webhook outbox: confirmation and its delivery intent commit
 * together. The retry worker owns the later network I/O, so a database outage
 * can never silently drop a confirmed-payment notification.
 */
export async function enqueueWebhookOutbox(txDb: any, transaction: any, client: any, event?: string) {
  if (!client?.webhookUrl) return
  const webhookEvent = event || (transaction.purpose === 'SUBSCRIPTION' ? 'subscription.payment_confirmed' : 'payment.confirmed')
  // The event ID lives inside the signed body as well as in the header, so a
  // captured delivery cannot be replayed under a fresh ID to defeat deduplication.
  const eventId = `evt_${crypto.randomBytes(16).toString('hex')}`
  const payload = {
    event: webhookEvent,
    eventId,
    clientId: client.id,
    businessName: client.businessName,
    transaction: {
      sessionId: transaction.sessionId,
      senderHandle: transaction.senderHandle,
      recipientHandle: transaction.recipientHandle,
      paymentMethod: transaction.paymentMethod,
      amountEgp: transaction.amountEgp,
      detectedAmountEgp: transaction.detectedAmountEgp,
      currency: transaction.currency,
      status: transaction.status,
      statusChangedAt: (transaction.updatedAt ?? new Date()).toISOString(),
      detectedRef: transaction.detectedRef,
      detectedAt: transaction.detectedAt?.toISOString() ?? null,
      note: transaction.note,
      productCategory: transaction.productCategory ?? null,
      items: transaction.items ?? null,
      createdAt: transaction.createdAt.toISOString(),
    },
  }
  // A newer status for the same checkout makes any older undelivered event for it
  // obsolete: drop those from the queue before queueing this one, so a retry can
  // never deliver an older fact after a newer one.
  await txDb.webhookLog.updateMany({
    where: {
      clientId: client.id,
      sessionId: transaction.sessionId,
      isSuccess: false,
      nextAttemptAt: { not: null },
    },
    data: {
      nextAttemptAt: null,
      outcomeKnown: true,
      response: `Superseded by ${webhookEvent}`,
    },
  }).catch(() => null)

  await txDb.webhookLog.create({
    data: {
      clientId: client.id,
      url: client.webhookUrl,
      event: webhookEvent,
      eventId,
      sessionId: transaction.sessionId,
      statusChangedAt: transaction.updatedAt ?? new Date(),
      payload: JSON.stringify(payload),
      isSuccess: false,
      attempt: 0,
      nextAttemptAt: new Date(),
      outcomeKnown: true,
    },
  })
}

export async function enqueueSubscriptionWebhookOutbox(txDb: any, client: any, event: string, data: any) {
  if (!client?.webhookUrl) return
  const eventId = `evt_${crypto.randomBytes(16).toString('hex')}`
  const payload = {
    event,
    eventId,
    clientId: client.id,
    businessName: client.businessName,
    data,
    createdAt: new Date().toISOString(),
  }
  await txDb.webhookLog.create({
    data: {
      clientId: client.id,
      url: client.webhookUrl,
      event,
      eventId,
      payload: JSON.stringify(payload),
      isSuccess: false,
      attempt: 0,
      nextAttemptAt: new Date(),
      outcomeKnown: true,
    },
  })
}

const INTERNAL_SUBSCRIPTION_METADATA_KEYS = new Set([
  'paymentMethod',
  'vodafoneCashWallet',
  'returnUrl',
  'idempotencyKey',
  'upfrontCycles',
  'oneTime',
])

export function extractPublicMetadata(meta: unknown): Record<string, unknown> {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(meta as Record<string, unknown>)) {
    if (!INTERNAL_SUBSCRIPTION_METADATA_KEYS.has(k)) {
      out[k] = v
    }
  }
  return out
}

async function reconcileLinkedCustomerInvoice(txDb: any, transaction: any, client: any, paidAt: Date) {
  const linkedInvoice = await txDb.customerInvoice.findFirst({
    where: {
      clientId: transaction.clientId,
      OR: [
        { sessionId: transaction.sessionId },
        { transactionId: transaction.id },
      ],
      status: { in: ['PENDING', 'OVERDUE'] },
    },
    include: { subscription: true },
  })
  if (!linkedInvoice) return

  const changed = await txDb.customerInvoice.updateMany({
    where: { id: linkedInvoice.id, clientId: transaction.clientId, status: { in: ['PENDING', 'OVERDUE'] } },
    data: { status: 'PAID', paidAt },
  })
  if (!changed.count) return

  let updatedSub = linkedInvoice.subscription ?? null
  if (linkedInvoice.subscriptionId) {
    const subUpdateData: Record<string, unknown> = {}
    const sub = linkedInvoice.subscription
    const rawSender = typeof transaction.senderHandle === 'string' ? transaction.senderHandle.trim() : ''
    const isRealSender =
      rawSender.length > 0 &&
      rawSender.toLowerCase() !== 'pending@instapay' &&
      rawSender.toLowerCase() !== 'pending@vodafone'

    // Auto-learn the customer's verified payment account on first confirmed payment
    if (sub && isRealSender) {
      const existingInstaPay = typeof sub.senderHandle === 'string' ? sub.senderHandle.trim().toLowerCase() : ''
      if (transaction.paymentMethod === 'INSTAPAY' && (!existingInstaPay || existingInstaPay === 'pending@instapay')) {
        subUpdateData.senderHandle = rawSender
      } else if (transaction.paymentMethod === 'VODAFONE_CASH') {
        const currentMeta =
          sub.metadata && typeof sub.metadata === 'object' && !Array.isArray(sub.metadata)
            ? (sub.metadata as Record<string, unknown>)
            : {}
        if (!currentMeta.vodafoneCashWallet) {
          subUpdateData.metadata = {
            ...currentMeta,
            vodafoneCashWallet: rawSender,
          }
        }
      }
    }

    if (Object.keys(subUpdateData).length > 0 && typeof txDb.customerSubscription?.update === 'function') {
      try {
        updatedSub = await txDb.customerSubscription.update({
          where: { id: linkedInvoice.subscriptionId },
          data: {
            ...subUpdateData,
            ...(sub?.status === 'PAST_DUE' ? { status: 'ACTIVE' } : {}),
          },
        })
      } catch {
        await txDb.customerSubscription.updateMany({
          where: { id: linkedInvoice.subscriptionId, clientId: transaction.clientId, status: 'PAST_DUE' },
          data: { status: 'ACTIVE' },
        })
      }
    } else {
      await txDb.customerSubscription.updateMany({
        where: { id: linkedInvoice.subscriptionId, clientId: transaction.clientId, status: 'PAST_DUE' },
        data: { status: 'ACTIVE' },
      })
    }
  }
  await enqueueSubscriptionWebhookOutbox(txDb, client, 'subscription.invoice_paid', {
    invoiceId: linkedInvoice.id,
    invoiceNumber: linkedInvoice.invoiceNumber,
    subscriptionId: linkedInvoice.subscriptionId,
    customerName: linkedInvoice.customerName,
    customerEmail: linkedInvoice.customerEmail,
    amountEgp: linkedInvoice.amountEgp,
    paidAt: paidAt.toISOString(),
    transactionId: transaction.id,
    sessionId: transaction.sessionId,
    paymentMethod: transaction.paymentMethod,
    billingPeriodStart: linkedInvoice.billingPeriodStart?.toISOString?.() ?? null,
    billingPeriodEnd: linkedInvoice.billingPeriodEnd?.toISOString?.() ?? null,
    nextBillingAt: updatedSub?.nextBillingAt?.toISOString?.() ?? null,
    manual: false,
    metadata: extractPublicMetadata(updatedSub?.metadata ?? linkedInvoice.metadata),
  })
}

/**
 * Settles an ordinary merchant checkout and consumes its quota reservation in
 * one database transaction. This prevents checkout creation from observing a
 * gap where the PENDING reservation is gone but txCount has not increased yet.
 */
export async function confirmOrdinaryCheckout(
  input: ConfirmOrdinaryCheckoutInput
): Promise<OrdinaryCheckoutSettlement | null> {
  if (input.allowedStatuses.length === 0) {
    throw new Error('At least one source status is required for checkout confirmation')
  }
  if (input.allowedStatuses.includes('CONFIRMED')) {
    throw new Error('CONFIRMED cannot be used as a source status for checkout confirmation')
  }

  return db.$transaction(async (txDb) => {
    const transition = await txDb.transaction.updateMany({
      where: {
        id: input.transactionId,
        clientId: input.clientId,
        purpose: 'CHECKOUT',
        subscriptionPlanName: null,
        ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
        status: { in: input.allowedStatuses },
      },
      data: {
        status: 'CONFIRMED',
        senderHandle: input.senderHandle,
        detectedRef: input.detectedRef,
        detectedAt: input.detectedAt,
        detectedAmountEgp: input.detectedAmountEgp,
        detectedAmountCents: input.detectedAmountCents,
      },
    })

    if (transition.count !== 1) {
      const existing = await txDb.transaction.findFirst({
        where: {
          id: input.transactionId,
          clientId: input.clientId,
          purpose: 'CHECKOUT',
          subscriptionPlanName: null,
        },
      })
      return existing ? { transaction: existing, newlyConfirmed: false } : null
    }

    await txDb.client.update({
      where: { id: input.clientId },
      data: { txCount: { increment: 1 } },
    })

    const transaction = await txDb.transaction.findUniqueOrThrow({
      where: { id: input.transactionId },
    })
    const client = await txDb.client.findUniqueOrThrow({ where: { id: input.clientId } })
    if (input.incomingEventId) {
      await txDb.incomingPaymentEvent.update({
        where: { id: input.incomingEventId, clientId: input.clientId, result: 'PROCESSING' },
        data: { result: 'CONFIRMED', sessionId: transaction.sessionId },
      })
    }
    await enqueueWebhookOutbox(txDb, transaction, client)
    await reconcileLinkedCustomerInvoice(txDb, transaction, client, input.detectedAt || new Date())
    return { transaction, newlyConfirmed: true }
  })
}

/**
 * Trusted settlement path for owner/platform-confirmed payments. The payment
 * state transition and any resulting entitlement change share one database
 * transaction, which makes repeated confirmations idempotent.
 */
export async function confirmTransactionAsOwner(sessionId: string) {
  return db.$transaction(async (txDb) => {
    const existing = await txDb.transaction.findUnique({
      where: { sessionId },
      include: { client: true },
    })
    if (!existing) return null
    if (existing.status === 'CONFIRMED') {
      return { transaction: existing, newlyConfirmed: false }
    }

    const transition = await txDb.transaction.updateMany({
      where: { id: existing.id, status: existing.status },
      data: {
        status: 'CONFIRMED',
        detectedAt: new Date(),
        detectedRef: 'ADMIN_FORCE_CONFIRM',
        detectedAmountEgp: existing.amountEgp,
        detectedAmountCents: existing.amountCents,
      },
    })
    if (transition.count !== 1) {
      throw new Error('Transaction state changed during confirmation')
    }

    if (existing.purpose === 'SUBSCRIPTION') {
      if (!existing.subscriptionPlanName) {
        throw new Error('Subscription transaction is missing its plan classification')
      }
      if (existing.subscriptionPlanName.startsWith('BUNDLE:')) {
        const purchase = await txDb.bundlePurchase.findFirst({
          where: {
            sessionId: existing.sessionId,
            clientId: existing.clientId,
            status: 'PENDING',
          },
        })
        if (!purchase) throw new Error('Pending bundle purchase record was not found')

        await txDb.client.update({
          where: { id: existing.clientId },
          data: { txLimit: { increment: purchase.extraTx } },
        })
        await txDb.bundlePurchase.update({
          where: { id: purchase.id },
          data: { status: 'CONFIRMED' },
        })
      } else {
        const plan = await txDb.plan.findUnique({ where: { name: existing.subscriptionPlanName } })
        if (!plan || plan.name === 'FREE_TRIAL') {
          throw new Error('Payable subscription plan was not found')
        }

        const now = Date.now()
        const currentEnd = existing.client.subscriptionEndsAt?.getTime() || 0
        const remainingTrialMs = existing.client.isFreeTrial ? Math.max(0, currentEnd - now) : 0
        const trialPlan = await txDb.plan.findUnique({ where: { name: 'FREE_TRIAL' } })
        let bonusDays = Math.ceil(remainingTrialMs / (24 * 60 * 60 * 1000))
        if (trialPlan?.periodDays) bonusDays = Math.min(bonusDays, trialPlan.periodDays)
        const periodDays = (plan.periodDays || 30) + bonusDays

        await txDb.client.update({
          where: { id: existing.clientId },
          data: {
            subscriptionPlan: plan.name,
            subscriptionEndsAt: new Date(now + periodDays * 24 * 60 * 60 * 1000),
            isFreeTrial: false,
            txLimit: plan.maxTransactions,
            txCount: 0,
          },
        })
      }
    } else if (existing.purpose === 'CHECKOUT' && !existing.subscriptionPlanName) {
      await txDb.client.update({
        where: { id: existing.clientId },
        data: { txCount: { increment: 1 } },
      })
    } else {
      throw new Error('Unsupported transaction classification')
    }

    const transaction = await txDb.transaction.findUniqueOrThrow({
      where: { id: existing.id },
      include: { client: true },
    })
    await enqueueWebhookOutbox(txDb, transaction, transaction.client)
    await reconcileLinkedCustomerInvoice(txDb, transaction, transaction.client, existing.detectedAt || new Date())
    return { transaction, newlyConfirmed: true }
  })
}
