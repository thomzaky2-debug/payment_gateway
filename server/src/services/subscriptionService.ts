import crypto from 'crypto'
import { db } from '../db.js'
import { toEgpCents } from '../lib/money.js'
import { parseInstaPayPaymentLink } from '../lib/instapayPaymentLink.js'
import { normalizeEgyptMobile } from '../lib/egyptMobile.js'
import { parseVodafoneCashPaymentLink } from '../lib/vodafoneCashPaymentLink.js'
import { sendApplicationEmail } from '../lib/emailDelivery.js'
import {
  renderInvoiceEmail,
  renderReminderEmail,
  renderPlatformRenewalEmail,
} from '../views/subscriptionEmail.js'
import { enqueueSubscriptionWebhookOutbox, extractPublicMetadata } from './settlementService.js'
export { extractPublicMetadata }
import { emitMerchantNotification } from './notificationService.js'
import { resolveCheckoutUrl } from '../lib/platformPayment.js'

export function validateSubscriptionReturnUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') {
    throw new Error('returnUrl must be an HTTP(S) URL or a local absolute path.')
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  let valid = false
  try {
    const url = new URL(trimmed)
    valid = ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch {
    valid = trimmed.startsWith('/') && !trimmed.startsWith('//')
  }
  if (!valid || /[\\\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('returnUrl must be an HTTP(S) URL or a local absolute path.')
  }
  return trimmed
}

export function calculateNextBillingDate(fromDate: Date, interval = 'MONTHLY', intervalDays = 30): Date {
  const next = new Date(fromDate.getTime())
  const normalized = (interval || 'MONTHLY').toUpperCase()

  switch (normalized) {
    case 'DAILY':
      next.setDate(next.getDate() + 1)
      break
    case 'WEEKLY':
      next.setDate(next.getDate() + 7)
      break
    case 'YEARLY':
      next.setFullYear(next.getFullYear() + 1)
      break
    case 'CUSTOM_DAYS':
      next.setDate(next.getDate() + Math.max(1, intervalDays))
      break
    case 'MONTHLY':
    default: {
      const targetMonth = next.getMonth() + 1
      next.setMonth(targetMonth)
      break
    }
  }
  return next
}

function generateInvoiceNumber(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const randomPart = crypto.randomBytes(3).toString('hex').toUpperCase()
  return `INV-${datePart}-${randomPart}`
}

export async function createCustomerSubscriptionPlan(
  clientId: string,
  data: {
    name: string
    description?: string
    amountEgp: number
    billingInterval?: string
    intervalDays?: number
  }
) {
  const cleanAmountEgp = Math.round(Number(data.amountEgp) * 100) / 100
  if (!Number.isFinite(cleanAmountEgp) || cleanAmountEgp <= 0) {
    throw new Error('Plan amount must be a positive number of EGP')
  }

  const interval = (data.billingInterval || 'MONTHLY').toUpperCase()
  const intervalDays = interval === 'CUSTOM_DAYS' ? Math.max(1, Number(data.intervalDays) || 30) : 30
  const amountCents = toEgpCents(cleanAmountEgp)

  return db.customerSubscriptionPlan.create({
    data: {
      clientId,
      name: String(data.name || '').trim(),
      description: data.description ? String(data.description).trim() : null,
      amountEgp: cleanAmountEgp,
      amountCents,
      billingInterval: interval,
      intervalDays,
      isActive: true,
    },
  })
}

export function hasMerchantInstaPay(client: {
  instapayHandle?: string | null
  instapayPaymentUrl?: string | null
}): boolean {
  const url = String(client.instapayPaymentUrl || '').trim()
  if (url) return true
  const handle = String(client.instapayHandle || '').trim()
  return Boolean(handle && !/^pending_/i.test(handle) && handle.toLowerCase() !== 'pending@instapay')
}

export async function createCustomerSubscription(
  clientId: string,
  data: {
    customerName: string
    customerEmail: string
    customerPhone?: string
    vodafoneCashWallet?: string
    senderHandle?: string
    paymentMethod?: 'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH'
    planId?: string
    amountEgp?: number
    billingInterval?: string
    intervalDays?: number
    reminderDaysBefore?: number
    description?: string
    firstBillingDate?: Date | string
    generateFirstInvoiceNow?: boolean
    chargeNow?: boolean
    upfrontCycles?: number
    returnUrl?: string | null
    redirectUrl?: string | null
    storeUrl?: string | null
    idempotencyKey?: string
    metadata?: any
  }
) {
  const client = await db.client.findUniqueOrThrow({ where: { id: clientId } })
  const cleanEmail = String(data.customerEmail || '').toLowerCase().trim()
  const cleanName = String(data.customerName || '').trim()

  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Valid customer email address is required')
  }
  if (!cleanName) {
    throw new Error('Customer name is required')
  }

  // Optional idempotency check for API retries
  const rawIdemKey = data.idempotencyKey !== undefined && data.idempotencyKey !== null
    ? String(data.idempotencyKey).trim()
    : ''
  if (rawIdemKey) {
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(rawIdemKey)) {
      throw new Error('Idempotency-Key must contain 8-128 letters, numbers, dots, colons, underscores or hyphens.')
    }
    if (typeof (db.customerSubscription as any).findFirst === 'function') {
      const existing = await db.customerSubscription.findFirst({
        where: {
          clientId,
          metadata: {
            path: ['idempotencyKey'],
            equals: rawIdemKey,
          },
        },
        include: {
          plan: true,
          invoices: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: { transaction: true },
          },
        },
      })
      if (existing) {
        const latestInv = (existing as any).invoices?.[0] || null
        const liveCheckoutUrl = latestInv?.sessionId
          ? resolveCheckoutUrl(latestInv.sessionId)
          : (latestInv?.checkoutUrl || null)
        return {
          subscription: existing,
          firstInvoice: latestInv
            ? {
                invoice: latestInv,
                transaction: latestInv.transaction || null,
                checkoutUrl: liveCheckoutUrl,
              }
            : null,
          idempotentReplay: true,
        }
      }
    }
  }

  const validReturnUrl = validateSubscriptionReturnUrl(data.returnUrl ?? data.redirectUrl ?? data.storeUrl)
  const rawUpfront = data.upfrontCycles !== undefined ? Number(data.upfrontCycles) : 1
  const upfrontCycles = Number.isFinite(rawUpfront) ? Math.min(36, Math.max(1, Math.trunc(rawUpfront))) : 1
  const shouldGenerateFirst = Boolean(data.generateFirstInvoiceNow ?? data.chargeNow ?? false)

  const hasInstaPay = hasMerchantInstaPay(client)
  const hasVodafone = Boolean(client.vodafoneCashNumber && String(client.vodafoneCashNumber).trim())
  if (!hasInstaPay && !hasVodafone) {
    throw new Error('Configure InstaPay or Vodafone Cash in Settings before creating subscriptions.')
  }

  const requestedMethod = String(data.paymentMethod || '').trim().toUpperCase()
  let resolvedMethod: 'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH'
  if (requestedMethod === 'VODAFONE_CASH') {
    if (!hasVodafone) {
      throw new Error('Configure your Vodafone Cash wallet in Settings before creating Vodafone Cash subscriptions.')
    }
    resolvedMethod = 'VODAFONE_CASH'
  } else if (requestedMethod === 'INSTAPAY') {
    if (!hasInstaPay) {
      throw new Error('Configure your InstaPay payment link in Settings before creating InstaPay subscriptions.')
    }
    resolvedMethod = 'INSTAPAY'
  } else if (requestedMethod === 'CUSTOMER_CHOICE') {
    if (!hasInstaPay || !hasVodafone) {
      throw new Error('Configure both InstaPay and Vodafone Cash in Settings to enable customer payment choice.')
    }
    resolvedMethod = 'CUSTOMER_CHOICE'
  } else {
    resolvedMethod = hasInstaPay && hasVodafone ? 'CUSTOMER_CHOICE' : hasInstaPay ? 'INSTAPAY' : 'VODAFONE_CASH'
  }

  const rawVfWallet = data.vodafoneCashWallet !== undefined && data.vodafoneCashWallet !== null
    ? String(data.vodafoneCashWallet).trim()
    : ''
  let normalizedVfWallet: string | null = null
  if (rawVfWallet) {
    normalizedVfWallet = normalizeEgyptMobile(rawVfWallet)
    if (!normalizedVfWallet) {
      throw new Error('Enter a valid Egyptian mobile number for the customer Vodafone Cash wallet.')
    }
  }

  let finalAmountEgp = 0
  let finalBillingInterval = (data.billingInterval || 'MONTHLY').toUpperCase()
  const defaultIntervalDays =
    finalBillingInterval === 'DAILY' ? 1 :
    finalBillingInterval === 'WEEKLY' ? 7 :
    finalBillingInterval === 'YEARLY' ? 365 : 30
  let finalIntervalDays = data.intervalDays !== undefined && Number(data.intervalDays) > 0
    ? Math.trunc(Number(data.intervalDays))
    : defaultIntervalDays
  let finalPlanId: string | null = null

  if (data.planId) {
    const plan = await db.customerSubscriptionPlan.findFirst({
      where: { id: data.planId, clientId, isActive: true },
    })
    if (!plan) throw new Error('Selected subscription plan not found or inactive')
    finalAmountEgp = plan.amountEgp
    finalBillingInterval = plan.billingInterval
    finalIntervalDays = plan.intervalDays
    finalPlanId = plan.id
  } else {
    finalAmountEgp = Math.round(Number(data.amountEgp) * 100) / 100
    if (!Number.isFinite(finalAmountEgp) || finalAmountEgp <= 0) {
      throw new Error('Valid subscription amount is required')
    }
  }

  const amountCents = toEgpCents(finalAmountEgp)
  const rawReminder = data.reminderDaysBefore !== undefined ? Number(data.reminderDaysBefore) : 2
  const reminderDaysBefore = Number.isFinite(rawReminder) ? Math.min(30, Math.max(0, Math.trunc(rawReminder))) : 2
  const now = new Date()
  const startDate = data.firstBillingDate ? new Date(data.firstBillingDate) : now
  const nextBillingAt = shouldGenerateFirst ? now : startDate
  const periodEnd = calculateNextBillingDate(startDate, finalBillingInterval, finalIntervalDays)

  const subMetadata: Record<string, unknown> = {
    ...(data.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata) ? data.metadata : {}),
    paymentMethod: resolvedMethod,
    vodafoneCashWallet: normalizedVfWallet,
    ...(validReturnUrl ? { returnUrl: validReturnUrl } : {}),
    ...(rawIdemKey ? { idempotencyKey: rawIdemKey } : {}),
    ...(upfrontCycles > 1 ? { upfrontCycles } : {}),
  }

  const subscription = await db.customerSubscription.create({
    data: {
      clientId,
      planId: finalPlanId,
      customerName: cleanName,
      customerEmail: cleanEmail,
      customerPhone: data.customerPhone ? String(data.customerPhone).trim() : null,
      senderHandle: data.senderHandle ? String(data.senderHandle).trim() : null,
      amountEgp: finalAmountEgp,
      amountCents,
      currency: 'EGP',
      billingInterval: finalBillingInterval,
      intervalDays: finalIntervalDays,
      reminderDaysBefore,
      status: 'ACTIVE',
      currentPeriodStart: startDate,
      currentPeriodEnd: periodEnd,
      nextBillingAt,
      description: data.description ? String(data.description).trim() : null,
      metadata: subMetadata as any,
    },
    include: { plan: true },
  })

  await enqueueSubscriptionWebhookOutbox(db, client, 'subscription.created', {
    subscriptionId: subscription.id,
    planId: subscription.planId,
    customerName: subscription.customerName,
    customerEmail: subscription.customerEmail,
    amountEgp: subscription.amountEgp,
    currency: subscription.currency,
    billingInterval: subscription.billingInterval,
    intervalDays: subscription.intervalDays,
    paymentMethod: resolvedMethod,
    status: subscription.status,
    metadata: extractPublicMetadata(subscription.metadata),
  }).catch((err) => console.warn(`[subscription] Failed enqueueing subscription.created for ${subscription.id}:`, err))

  // If immediate invoice generation is requested, create it now
  let firstInvoice = null
  if (shouldGenerateFirst) {
    firstInvoice = await generateInvoiceForSubscription(subscription.id, now, {
      cycles: upfrontCycles,
      returnUrl: validReturnUrl,
    })
  }

  return { subscription, firstInvoice, idempotentReplay: false }
}

export async function generateInvoiceForSubscription(
  subscriptionId: string,
  now = new Date(),
  options?: { cycles?: number; returnUrl?: string | null }
) {
  return db.$transaction(async (tx) => {
    const sub = await tx.customerSubscription.findUniqueOrThrow({
      where: { id: subscriptionId },
      include: { client: true, plan: true },
    })

    if (sub.status !== 'ACTIVE' && sub.status !== 'PAST_DUE') {
      throw new Error(`Cannot generate invoice for subscription with status: ${sub.status}`)
    }

    const client = sub.client
    const invoiceNumber = generateInvoiceNumber()
    const rawCycles = options?.cycles !== undefined ? Number(options.cycles) : 1
    const cycles = Number.isFinite(rawCycles) ? Math.min(36, Math.max(1, Math.trunc(rawCycles))) : 1
    const amountEgp = Math.round(sub.amountEgp * cycles * 100) / 100
    const amountCents = toEgpCents(amountEgp)
    const dueDate = new Date(now.getTime() + Math.max(1, sub.intervalDays) * 24 * 60 * 60 * 1000)
    const effectiveReturnUrl = validateSubscriptionReturnUrl(
      options?.returnUrl !== undefined ? options.returnUrl : ((sub.metadata as any)?.returnUrl ?? null)
    )

    // Build InstaPay deep link for this merchant
    const safeHandleLocal = encodeURIComponent((client.instapayHandle || 'merchant').replace(/@instapay$/i, ''))
    let deepLinkUrl = `https://ipn.eg/S/${safeHandleLocal}/instapay`
    if (client.instapayPaymentUrl) {
      const parsed = parseInstaPayPaymentLink(client.instapayPaymentUrl)
      if (parsed) {
        deepLinkUrl = parsed.paymentUrl
      }
    }

    // 1. Create checkout Transaction for this invoice respecting payment method preference
    const hasInstaPay = hasMerchantInstaPay(client)
    const hasVodafone = Boolean(client.vodafoneCashNumber && String(client.vodafoneCashNumber).trim())
    const storedMethod = String((sub.metadata as any)?.paymentMethod || '').trim().toUpperCase()
    const defaultMethod: 'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH' =
      hasInstaPay && hasVodafone ? 'CUSTOMER_CHOICE' : hasInstaPay ? 'INSTAPAY' : 'VODAFONE_CASH'

    let preferredMethod: 'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH' = defaultMethod
    if (storedMethod === 'VODAFONE_CASH' && hasVodafone) {
      preferredMethod = 'VODAFONE_CASH'
    } else if (storedMethod === 'INSTAPAY' && hasInstaPay) {
      preferredMethod = 'INSTAPAY'
    } else if (storedMethod === 'CUSTOMER_CHOICE' && hasInstaPay && hasVodafone) {
      preferredMethod = 'CUSTOMER_CHOICE'
    }

    let txData: {
      paymentMethod: 'INSTAPAY' | 'VODAFONE_CASH'
      paymentMethodSelectedAt?: Date | null
      allowPaymentChoice: boolean
      senderHandle: string
      recipientHandle: string
      deepLinkUrl: string
    }

    if (preferredMethod === 'VODAFONE_CASH' && hasVodafone) {
      const senderPhone = normalizeEgyptMobile((sub.metadata as any)?.vodafoneCashWallet)
      const vfLink = parseVodafoneCashPaymentLink(client.vodafoneCashPaymentUrl) ?? ''
      if (senderPhone) {
        txData = {
          paymentMethod: 'VODAFONE_CASH',
          paymentMethodSelectedAt: now,
          allowPaymentChoice: false,
          senderHandle: senderPhone,
          recipientHandle: client.vodafoneCashNumber!,
          deepLinkUrl: vfLink,
        }
      } else {
        txData = {
          paymentMethod: 'VODAFONE_CASH',
          paymentMethodSelectedAt: null,
          allowPaymentChoice: false,
          senderHandle: 'pending@vodafone',
          recipientHandle: client.vodafoneCashNumber!,
          deepLinkUrl: vfLink,
        }
      }
    } else if (preferredMethod === 'CUSTOMER_CHOICE' && hasInstaPay && hasVodafone) {
      txData = {
        paymentMethod: 'INSTAPAY',
        allowPaymentChoice: true,
        senderHandle: sub.senderHandle?.trim() || 'pending@instapay',
        recipientHandle: client.instapayHandle || 'merchant@instapay',
        deepLinkUrl,
      }
    } else {
      txData = {
        paymentMethod: 'INSTAPAY',
        allowPaymentChoice: false,
        senderHandle: sub.senderHandle?.trim() || 'pending@instapay',
        recipientHandle: client.instapayHandle || 'merchant@instapay',
        deepLinkUrl,
      }
    }

    const cycleSuffix = cycles > 1 ? ` (${cycles} cycles upfront)` : ''
    const transaction = await tx.transaction.create({
      data: {
        clientId: client.id,
        ...txData,
        amountEgp,
        amountCents,
        currency: 'EGP',
        status: 'PENDING',
        purpose: 'CHECKOUT',
        note: `Invoice ${invoiceNumber} - ${sub.description || sub.plan?.name || 'Recurring Subscription'}${cycleSuffix}`,
        returnUrl: effectiveReturnUrl,
        deepLinkToken: crypto.randomBytes(16).toString('hex'),
        expiresAt: dueDate,
      },
    })

    const checkoutUrl = resolveCheckoutUrl(transaction.sessionId)
    const newPeriodStart = sub.nextBillingAt
    let newPeriodEnd = new Date(newPeriodStart.getTime())
    for (let i = 0; i < cycles; i++) {
      newPeriodEnd = calculateNextBillingDate(newPeriodEnd, sub.billingInterval, sub.intervalDays)
    }

    // 2. Create CustomerInvoice
    const invoice = await tx.customerInvoice.create({
      data: {
        invoiceNumber,
        clientId: client.id,
        subscriptionId: sub.id,
        transactionId: transaction.id,
        customerName: sub.customerName,
        customerEmail: sub.customerEmail,
        customerPhone: sub.customerPhone,
        senderHandle: sub.senderHandle,
        amountEgp,
        amountCents,
        currency: 'EGP',
        status: 'PENDING',
        billingPeriodStart: newPeriodStart,
        billingPeriodEnd: newPeriodEnd,
        dueDate,
        sessionId: transaction.sessionId,
        checkoutUrl,
        ...(cycles > 1 ? { metadata: { cycles } as any } : {}),
      },
    })

    // 3. Advance subscription schedule
    const nextBillingAt = newPeriodEnd

    await tx.customerSubscription.update({
      where: { id: sub.id },
      data: {
        currentPeriodStart: newPeriodStart,
        currentPeriodEnd: newPeriodEnd,
        nextBillingAt,
        lastInvoiceAt: now,
      },
    })

    // 4. Enqueue webhook outbox
    await enqueueSubscriptionWebhookOutbox(tx, client, 'subscription.invoice_created', {
      subscriptionId: sub.id,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      customerName: invoice.customerName,
      customerEmail: invoice.customerEmail,
      amountEgp: invoice.amountEgp,
      currency: invoice.currency,
      paymentMethod: txData.paymentMethod,
      allowPaymentChoice: txData.allowPaymentChoice,
      cycles,
      billingPeriodStart: newPeriodStart.toISOString(),
      billingPeriodEnd: newPeriodEnd.toISOString(),
      dueDate: invoice.dueDate.toISOString(),
      checkoutUrl: invoice.checkoutUrl,
      sessionId: transaction.sessionId,
      metadata: extractPublicMetadata(sub.metadata),
    })

    // 5. Send customer invoice email asynchronously
    const emailContent = renderInvoiceEmail({
      businessName: client.businessName,
      customerName: sub.customerName,
      invoiceNumber: invoice.invoiceNumber,
      amountEgp: invoice.amountEgp,
      dueDate: invoice.dueDate,
      checkoutUrl,
      note: `${sub.description || sub.plan?.name || ''}${cycleSuffix}`.trim() || undefined,
      paymentMethod: preferredMethod,
    })

    sendApplicationEmail({
      to: sub.customerEmail,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    }).catch((err) => console.warn(`[subscription] Email send failure for invoice ${invoice.id}:`, err))

    return { invoice, transaction, checkoutUrl }
  })
}

export async function createOneTimeInvoice(
  clientId: string,
  data: {
    customerName: string
    customerEmail: string
    customerPhone?: string
    vodafoneCashWallet?: string
    senderHandle?: string
    paymentMethod?: 'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH'
    amountEgp: number
    dueInDays?: number
    description?: string
    returnUrl?: string | null
    redirectUrl?: string | null
    storeUrl?: string | null
    metadata?: any
  },
  now = new Date()
) {
  const client = await db.client.findUniqueOrThrow({ where: { id: clientId } })
  const cleanEmail = String(data.customerEmail || '').toLowerCase().trim()
  const cleanName = String(data.customerName || '').trim()
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Valid customer email address is required')
  }
  if (!cleanName) {
    throw new Error('Customer name is required')
  }

  const amountEgp = Math.round(Number(data.amountEgp) * 100) / 100
  if (!Number.isFinite(amountEgp) || amountEgp <= 0) {
    throw new Error('Valid invoice amount is required')
  }
  const amountCents = toEgpCents(amountEgp)
  const rawDueDays = data.dueInDays !== undefined ? Number(data.dueInDays) : 7
  const dueInDays = Number.isFinite(rawDueDays) ? Math.min(90, Math.max(1, Math.trunc(rawDueDays))) : 7
  const dueDate = new Date(now.getTime() + dueInDays * 24 * 60 * 60 * 1000)
  const validReturnUrl = validateSubscriptionReturnUrl(data.returnUrl ?? data.redirectUrl ?? data.storeUrl)

  const hasInstaPay = hasMerchantInstaPay(client)
  const hasVodafone = Boolean(client.vodafoneCashNumber && String(client.vodafoneCashNumber).trim())
  if (!hasInstaPay && !hasVodafone) {
    throw new Error('Configure InstaPay or Vodafone Cash in Settings before creating invoices.')
  }

  const requestedMethod = String(data.paymentMethod || '').trim().toUpperCase()
  let resolvedMethod: 'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH'
  if (requestedMethod === 'VODAFONE_CASH') {
    if (!hasVodafone) {
      throw new Error('Configure your Vodafone Cash wallet in Settings before creating Vodafone Cash invoices.')
    }
    resolvedMethod = 'VODAFONE_CASH'
  } else if (requestedMethod === 'INSTAPAY') {
    if (!hasInstaPay) {
      throw new Error('Configure your InstaPay payment link in Settings before creating InstaPay invoices.')
    }
    resolvedMethod = 'INSTAPAY'
  } else if (requestedMethod === 'CUSTOMER_CHOICE') {
    if (!hasInstaPay || !hasVodafone) {
      throw new Error('Configure both InstaPay and Vodafone Cash in Settings to enable customer payment choice.')
    }
    resolvedMethod = 'CUSTOMER_CHOICE'
  } else {
    resolvedMethod = hasInstaPay && hasVodafone ? 'CUSTOMER_CHOICE' : hasInstaPay ? 'INSTAPAY' : 'VODAFONE_CASH'
  }

  const rawVfWallet = data.vodafoneCashWallet !== undefined && data.vodafoneCashWallet !== null
    ? String(data.vodafoneCashWallet).trim()
    : ''
  let normalizedVfWallet: string | null = null
  if (rawVfWallet) {
    normalizedVfWallet = normalizeEgyptMobile(rawVfWallet)
    if (!normalizedVfWallet) {
      throw new Error('Enter a valid Egyptian mobile number for the customer Vodafone Cash wallet.')
    }
  }

  const safeHandleLocal = encodeURIComponent((client.instapayHandle || 'merchant').replace(/@instapay$/i, ''))
  let deepLinkUrl = `https://ipn.eg/S/${safeHandleLocal}/instapay`
  if (client.instapayPaymentUrl) {
    const parsed = parseInstaPayPaymentLink(client.instapayPaymentUrl)
    if (parsed) {
      deepLinkUrl = parsed.paymentUrl
    }
  }

  const cleanSenderHandle = data.senderHandle ? String(data.senderHandle).trim() : null
  let txData: {
    paymentMethod: 'INSTAPAY' | 'VODAFONE_CASH'
    paymentMethodSelectedAt?: Date | null
    allowPaymentChoice: boolean
    senderHandle: string
    recipientHandle: string
    deepLinkUrl: string
  }

  if (resolvedMethod === 'VODAFONE_CASH' && hasVodafone) {
    const vfLink = parseVodafoneCashPaymentLink(client.vodafoneCashPaymentUrl) ?? ''
    if (normalizedVfWallet) {
      txData = {
        paymentMethod: 'VODAFONE_CASH',
        paymentMethodSelectedAt: now,
        allowPaymentChoice: false,
        senderHandle: normalizedVfWallet,
        recipientHandle: client.vodafoneCashNumber!,
        deepLinkUrl: vfLink,
      }
    } else {
      txData = {
        paymentMethod: 'VODAFONE_CASH',
        paymentMethodSelectedAt: null,
        allowPaymentChoice: false,
        senderHandle: 'pending@vodafone',
        recipientHandle: client.vodafoneCashNumber!,
        deepLinkUrl: vfLink,
      }
    }
  } else if (resolvedMethod === 'CUSTOMER_CHOICE' && hasInstaPay && hasVodafone) {
    txData = {
      paymentMethod: 'INSTAPAY',
      allowPaymentChoice: true,
      senderHandle: cleanSenderHandle || 'pending@instapay',
      recipientHandle: client.instapayHandle || 'merchant@instapay',
      deepLinkUrl,
    }
  } else {
    txData = {
      paymentMethod: 'INSTAPAY',
      allowPaymentChoice: false,
      senderHandle: cleanSenderHandle || 'pending@instapay',
      recipientHandle: client.instapayHandle || 'merchant@instapay',
      deepLinkUrl,
    }
  }

  const invoiceNumber = generateInvoiceNumber()
  const description = data.description ? String(data.description).trim() : null
  const invMetadata: Record<string, unknown> = {
    ...(data.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata) ? data.metadata : {}),
    oneTime: true,
    paymentMethod: resolvedMethod,
    ...(normalizedVfWallet ? { vodafoneCashWallet: normalizedVfWallet } : {}),
    ...(validReturnUrl ? { returnUrl: validReturnUrl } : {}),
  }

  return db.$transaction(async (tx) => {
    const transaction = await tx.transaction.create({
      data: {
        clientId: client.id,
        ...txData,
        amountEgp,
        amountCents,
        currency: 'EGP',
        status: 'PENDING',
        purpose: 'CHECKOUT',
        note: `Invoice ${invoiceNumber}${description ? ` - ${description}` : ' - One-Time Invoice'}`,
        returnUrl: effectiveReturnUrlForCreate(validReturnUrl),
        deepLinkToken: crypto.randomBytes(16).toString('hex'),
        expiresAt: dueDate,
      },
    })

    const checkoutUrl = resolveCheckoutUrl(transaction.sessionId)
    const invoice = await tx.customerInvoice.create({
      data: {
        invoiceNumber,
        clientId: client.id,
        subscriptionId: null,
        transactionId: transaction.id,
        customerName: cleanName,
        customerEmail: cleanEmail,
        customerPhone: data.customerPhone ? String(data.customerPhone).trim() : null,
        senderHandle: cleanSenderHandle,
        amountEgp,
        amountCents,
        currency: 'EGP',
        status: 'PENDING',
        billingPeriodStart: now,
        billingPeriodEnd: dueDate,
        dueDate,
        sessionId: transaction.sessionId,
        checkoutUrl,
        metadata: invMetadata as any,
      },
    })

    await enqueueSubscriptionWebhookOutbox(tx, client, 'subscription.invoice_created', {
      subscriptionId: null,
      oneTime: true,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      customerName: invoice.customerName,
      customerEmail: invoice.customerEmail,
      amountEgp: invoice.amountEgp,
      currency: invoice.currency,
      paymentMethod: txData.paymentMethod,
      allowPaymentChoice: txData.allowPaymentChoice,
      dueDate: invoice.dueDate.toISOString(),
      checkoutUrl,
      sessionId: transaction.sessionId,
      metadata: extractPublicMetadata(invMetadata),
    })

    const emailContent = renderInvoiceEmail({
      businessName: client.businessName,
      customerName: cleanName,
      invoiceNumber,
      amountEgp,
      dueDate,
      checkoutUrl,
      note: description || undefined,
      paymentMethod: resolvedMethod,
      oneTime: true,
    })

    sendApplicationEmail({
      to: cleanEmail,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    }).catch((err) => console.warn(`[subscription] Email send failure for one-time invoice ${invoice.id}:`, err))

    return { invoice, transaction, checkoutUrl }
  })
}

function effectiveReturnUrlForCreate(url: string | null): string | null {
  return url
}

export async function sendInvoiceReminder(invoiceId: string, now = new Date()) {
  const invoice = await db.customerInvoice.findUnique({
    where: { id: invoiceId },
    include: { client: true, subscription: true, transaction: true },
  })

  if (!invoice || (invoice.status !== 'PENDING' && invoice.status !== 'OVERDUE')) {
    return false
  }

  const client = invoice.client
  const invMetaMethod = String((invoice.metadata as any)?.paymentMethod || (invoice.subscription as any)?.metadata?.paymentMethod || '').trim().toUpperCase()
  const tx = (invoice as any).transaction
  const reminderPaymentMethod: 'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH' =
    tx?.allowPaymentChoice || invMetaMethod === 'CUSTOMER_CHOICE'
      ? 'CUSTOMER_CHOICE'
      : tx?.paymentMethod === 'VODAFONE_CASH' || invMetaMethod === 'VODAFONE_CASH'
        ? 'VODAFONE_CASH'
        : 'INSTAPAY'
  const isOneTime = !invoice.subscriptionId || Boolean((invoice.metadata as any)?.oneTime)

  const emailContent = renderReminderEmail({
    businessName: client.businessName,
    customerName: invoice.customerName,
    invoiceNumber: invoice.invoiceNumber,
    amountEgp: invoice.amountEgp,
    dueDate: invoice.dueDate,
    checkoutUrl: invoice.sessionId ? resolveCheckoutUrl(invoice.sessionId) : (invoice.checkoutUrl || ''),
    paymentMethod: reminderPaymentMethod,
    oneTime: isOneTime,
  })

  await sendApplicationEmail({
    to: invoice.customerEmail,
    subject: emailContent.subject,
    html: emailContent.html,
    text: emailContent.text,
  }).catch((err) => console.warn(`[subscription] Reminder email failure for invoice ${invoice.id}:`, err))

  await db.customerInvoice.update({
    where: { id: invoice.id },
    data: { reminderSentAt: now },
  })

  const liveCheckoutUrl = invoice.sessionId ? resolveCheckoutUrl(invoice.sessionId) : (invoice.checkoutUrl || '')
  await enqueueSubscriptionWebhookOutbox(db, client, 'subscription.invoice_reminder', {
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    subscriptionId: invoice.subscriptionId,
    customerEmail: invoice.customerEmail,
    amountEgp: invoice.amountEgp,
    dueDate: invoice.dueDate.toISOString(),
    checkoutUrl: liveCheckoutUrl,
    reminderSentAt: now.toISOString(),
    metadata: extractPublicMetadata((invoice.subscription as any)?.metadata ?? invoice.metadata),
  })

  return true
}

export async function processScheduledInvoices(now = new Date(), clientId?: string): Promise<{ generated: number; errors: number }> {
  // Find all active subscriptions where nextBillingAt <= now
  const dueSubscriptions = await db.customerSubscription.findMany({
    where: {
      clientId,
      status: 'ACTIVE',
      nextBillingAt: { lte: now },
    },
    take: 100,
  })

  let generated = 0
  let errors = 0

  for (const sub of dueSubscriptions) {
    try {
      await generateInvoiceForSubscription(sub.id, now)
      generated++
    } catch (err) {
      errors++
      console.error(`[subscription-scheduler] Failed to generate invoice for subscription ${sub.id}:`, err)
    }
  }

  return { generated, errors }
}

export async function processUpcomingInvoiceReminders(now = new Date(), clientId?: string): Promise<number> {
  const pendingInvoices = await db.customerInvoice.findMany({
    where: {
      clientId,
      status: 'PENDING',
      reminderSentAt: null,
      dueDate: { gt: now },
    },
    include: { subscription: true, client: true },
    take: 100,
  })

  let count = 0
  for (const inv of pendingInvoices) {
    const reminderDays = inv.subscription?.reminderDaysBefore ?? 2
    const reminderThresholdMs = reminderDays * 24 * 60 * 60 * 1000
    if (now.getTime() >= inv.dueDate.getTime() - reminderThresholdMs) {
      try {
        await sendInvoiceReminder(inv.id, now)
        count++
      } catch (err) {
        console.warn(`[subscription-scheduler] Failed sending reminder for invoice ${inv.id}:`, err)
      }
    }
  }
  return count
}

export async function processOverdueInvoices(now = new Date(), clientId?: string): Promise<number> {
  const overdueInvoices = await db.customerInvoice.findMany({
    where: {
      clientId,
      status: 'PENDING',
      dueDate: { lt: now },
    },
    include: { client: true, subscription: true },
    take: 100,
  })

  let count = 0
  for (const inv of overdueInvoices) {
    try {
      const markedOverdue = await db.$transaction(async (tx) => {
        const changed = await tx.customerInvoice.updateMany({
          where: { id: inv.id, clientId: inv.clientId, status: 'PENDING', dueDate: { lt: now } },
          data: { status: 'OVERDUE', overdueNotifiedAt: now },
        })
        if (!changed.count) return false
        if (inv.subscriptionId) {
          await tx.customerSubscription.updateMany({
            where: { id: inv.subscriptionId, clientId: inv.clientId, status: 'ACTIVE' },
            data: { status: 'PAST_DUE' },
          })
        }
        await enqueueSubscriptionWebhookOutbox(tx, inv.client, 'subscription.past_due', {
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber,
          subscriptionId: inv.subscriptionId,
          customerEmail: inv.customerEmail,
          amountEgp: inv.amountEgp,
          dueDate: inv.dueDate.toISOString(),
          checkoutUrl: inv.sessionId ? resolveCheckoutUrl(inv.sessionId) : (inv.checkoutUrl || ''),
          overdueAt: now.toISOString(),
          metadata: extractPublicMetadata((inv as any).subscription?.metadata ?? (inv as any).metadata),
        })
        return true
      })
      if (markedOverdue) count++
    } catch (err) {
      console.warn(`[subscription-scheduler] Failed marking invoice overdue ${inv.id}:`, err)
    }
  }
  return count
}

export async function processPlatformSubscriptionRenewals(now = new Date(), clientId?: string): Promise<number> {
  // Find approved active merchants whose paid subscription ends within 3 days or is overdue
  const threeDaysFuture = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000)
  const expiringMerchants = await db.client.findMany({
    where: {
      id: clientId,
      approvalStatus: 'APPROVED',
      isActive: true,
      subscriptionPlan: { not: 'FREE_TRIAL' },
      subscriptionEndsAt: { lte: threeDaysFuture },
    },
    take: 50,
  })

  let count = 0
  const platformHandle = process.env.PLATFORM_INSTAPAY_HANDLE || 'platform@instapay'
  const platformPaymentUrl =
    process.env.PLATFORM_INSTAPAY_PAYMENT_URL ||
    `https://ipn.eg/S/platform/instapay/SUBSCRIPTION`

  for (const merchant of expiringMerchants) {
    try {
      // Check if a pending renewal checkout already exists from the last 24 hours
      const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
      const existingPending = await db.transaction.findFirst({
        where: {
          clientId: merchant.id,
          purpose: 'SUBSCRIPTION',
          status: 'PENDING',
          createdAt: { gte: oneDayAgo },
        },
      })

      if (existingPending) {
        continue
      }

      const plan = await db.plan.findUnique({ where: { name: merchant.subscriptionPlan } })
      if (!plan || !plan.isActive || plan.priceEgp <= 0) continue

      const amountEgp = plan.offerPriceEgp && plan.offerEndsAt && plan.offerEndsAt > now
        ? plan.offerPriceEgp
        : plan.priceEgp
      const amountCents = toEgpCents(amountEgp)
      const expiresAt = new Date(now.getTime() + 72 * 60 * 60 * 1000) // 72h renewal grace

      const transaction = await db.transaction.create({
        data: {
          clientId: merchant.id,
          senderHandle: merchant.instapayHandle || 'merchant@instapay',
          recipientHandle: platformHandle,
          amountEgp,
          amountCents,
          currency: 'EGP',
          status: 'PENDING',
          purpose: 'SUBSCRIPTION',
          subscriptionPlanName: plan.name,
          note: `Automated Platform Subscription Renewal (${plan.name} Tier)`,
          deepLinkUrl: platformPaymentUrl,
          deepLinkToken: 'platform_renewal',
          expiresAt,
        },
      })

      const checkoutUrl = resolveCheckoutUrl(transaction.sessionId)

      // 1. In-app merchant notification & realtime socket notification
      const notif = await db.merchantNotification.create({
        data: {
          clientId: merchant.id,
          title: `Subscription Renewal Due: ${plan.name} Tier`,
          message: `Your NilePay gateway subscription is expiring soon. Click here to renew your plan for ${amountEgp.toFixed(2)} EGP via InstaPay.`,
          severity: 'WARNING',
        },
      })

      emitMerchantNotification(merchant.id, {
        id: notif.id,
        title: notif.title,
        message: notif.message,
        severity: notif.severity,
        createdAt: notif.createdAt.toISOString(),
      })

      // 3. Email reminder
      if (merchant.email) {
        const email = renderPlatformRenewalEmail({
          businessName: merchant.businessName,
          planName: plan.name,
          amountEgp,
          expiryDate: merchant.subscriptionEndsAt || now,
          checkoutUrl,
          platformHandle,
        })

        sendApplicationEmail({
          to: merchant.email,
          subject: email.subject,
          html: email.html,
          text: email.text,
        }).catch((err) => console.warn(`[subscription-renewal] Email send error for merchant ${merchant.id}:`, err))
      }

      count++
    } catch (err) {
      console.warn(`[subscription-renewal] Failed processing renewal for merchant ${merchant.id}:`, err)
    }
  }

  return count
}

export async function getSubscriptionStats(clientId: string) {
  const [
    activeSubscribers,
    pausedSubscribers,
    pastDueSubscribers,
    cancelledSubscribers,
    plansCount,
    invoicesStats,
    paidInvoicesStats,
    overdueCount,
  ] = await Promise.all([
    db.customerSubscription.count({ where: { clientId, status: 'ACTIVE' } }),
    db.customerSubscription.count({ where: { clientId, status: 'PAUSED' } }),
    db.customerSubscription.count({ where: { clientId, status: 'PAST_DUE' } }),
    db.customerSubscription.count({ where: { clientId, status: 'CANCELLED' } }),
    db.customerSubscriptionPlan.count({ where: { clientId, isActive: true } }),
    db.customerInvoice.aggregate({
      where: { clientId, status: 'PENDING' },
      _sum: { amountEgp: true },
      _count: { _all: true },
    }),
    db.customerInvoice.aggregate({
      where: { clientId, status: 'PAID' },
      _sum: { amountEgp: true },
      _count: { _all: true },
    }),
    db.customerInvoice.count({ where: { clientId, status: 'OVERDUE' } }),
  ])

  const nowMs = Date.now()
  const sevenDaysMs = nowMs + 7 * 24 * 60 * 60 * 1000

  // Calculate monthly recurring revenue (MRR) and 7-day forecast from active subscriptions
  const activeSubs = await db.customerSubscription.findMany({
    where: { clientId, status: 'ACTIVE' },
    select: { amountEgp: true, billingInterval: true, intervalDays: true, nextBillingAt: true },
  })

  let mrrEgp = 0
  let upcoming7DaysCount = 0
  let upcoming7DaysTotalEgp = 0
  for (const s of activeSubs) {
    const interval = s.billingInterval || 'MONTHLY'
    if (interval === 'MONTHLY') mrrEgp += s.amountEgp
    else if (interval === 'WEEKLY') mrrEgp += s.amountEgp * (30 / 7)
    else if (interval === 'DAILY') mrrEgp += s.amountEgp * 30
    else if (interval === 'YEARLY') mrrEgp += s.amountEgp / 12
    else if (interval === 'CUSTOM_DAYS') mrrEgp += s.amountEgp * (30 / Math.max(1, s.intervalDays))

    if (s.nextBillingAt) {
      const nextMs = new Date(s.nextBillingAt).getTime()
      if (Number.isFinite(nextMs) && nextMs <= sevenDaysMs) {
        upcoming7DaysCount++
        upcoming7DaysTotalEgp += s.amountEgp
      }
    }
  }

  const paidInvoicesCount = paidInvoicesStats._count._all || 0
  const pendingInvoicesCount = invoicesStats._count._all || 0
  const denominator = paidInvoicesCount + pendingInvoicesCount + overdueCount
  const collectionRatePercent = denominator > 0 ? Math.round((paidInvoicesCount / denominator) * 100) : 100

  return {
    activeSubscribers,
    pausedSubscribers,
    pastDueSubscribers,
    cancelledSubscribers,
    plansCount,
    monthlyRecurringRevenueEgp: Math.round(mrrEgp * 100) / 100,
    pendingInvoicesCount,
    pendingInvoicesTotalEgp: Math.round((invoicesStats._sum.amountEgp || 0) * 100) / 100,
    paidInvoicesCount,
    collectedTotalEgp: Math.round((paidInvoicesStats._sum.amountEgp || 0) * 100) / 100,
    overdueInvoicesCount: overdueCount,
    collectionRatePercent,
    upcoming7DaysCount,
    upcoming7DaysTotalEgp: Math.round(upcoming7DaysTotalEgp * 100) / 100,
  }
}
