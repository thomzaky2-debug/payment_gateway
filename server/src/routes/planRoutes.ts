import { Router, Request, Response } from 'express'
import { db } from '../db.js'
import { toEgpCents } from '../lib/money.js'
import { requireMerchant } from '../middleware/requireMerchant.js'
import { sendInternalError } from '../lib/safeError.js'
import { createRateLimiterWithKey } from '../lib/rateLimiter.js'
import { sendApplicationEmail } from '../lib/emailDelivery.js'
import { getBillingHistory, hasUsedTrial } from '../services/billingHistoryService.js'
import { defaultSiteSettings, escapeHtml, getPublicSiteSettings } from '../services/publicSiteSettings.js'
import { getPlatformVodafoneCash, resolveCheckoutUrl } from '../lib/platformPayment.js'

export const planRouter = Router()
export const planCatalogRouter = Router()

const enterpriseInquiryLimiter = createRateLimiterWithKey(
  15 * 60 * 1000,
  3,
  'Too many callback requests. Please wait a few minutes or contact support directly.',
  (req) => `enterprise-inquiry:${(req as any).client?.id || 'unknown'}`
)

class PlanRequestError extends Error {
  status = 400
}

function publicPlanWithOffer(plan: any, now = new Date()) {
  const hasActiveOffer =
    Number.isFinite(plan.offerPriceEgp) &&
    plan.offerPriceEgp > 0 &&
    plan.offerPriceEgp < plan.priceEgp &&
    plan.offerEndsAt instanceof Date &&
    plan.offerEndsAt.getTime() > now.getTime()
  const effectivePriceEgp = hasActiveOffer ? plan.offerPriceEgp : plan.priceEgp
  return {
    ...plan,
    offerPriceEgp: hasActiveOffer ? plan.offerPriceEgp : null,
    offerLabel: hasActiveOffer ? plan.offerLabel : null,
    offerEndsAt: hasActiveOffer ? plan.offerEndsAt : null,
    hasActiveOffer,
    effectivePriceEgp,
    offerSavingsEgp: hasActiveOffer ? Number((plan.priceEgp - effectivePriceEgp).toFixed(2)) : 0,
    offerDiscountPercent: hasActiveOffer
      ? Math.round(((plan.priceEgp - effectivePriceEgp) / plan.priceEgp) * 100)
      : 0,
  }
}

function safeMerchantClient(client: any) {
  if (!client) return null
  return {
    id: client.id,
    businessName: client.businessName,
    businessType: client.businessType,
    email: client.email,
    slug: client.slug,
    instapayHandle: client.instapayHandle,
    instapayPaymentUrl: client.instapayPaymentUrl,
    approvalStatus: client.approvalStatus,
    isActive: client.isActive,
    subscriptionPlan: client.subscriptionPlan,
    subscriptionEndsAt: client.subscriptionEndsAt,
    isFreeTrial: client.isFreeTrial,
    txLimit: client.txLimit,
    txCount: client.txCount,
    checkoutTtlMin: client.checkoutTtlMin,
    createdAt: client.createdAt,
    updatedAt: client.updatedAt,
  }
}

export async function activateFreeTrial(client: any) {
  if (hasUsedTrial(client)) {
    throw new PlanRequestError('You have already utilized your introductory Free Trial. Please choose a subscription tier.')
  }

  const trialPlan = await db.plan.findUnique({ where: { name: 'FREE_TRIAL' } })
  if (!trialPlan || !trialPlan.isActive) {
    throw new PlanRequestError('Free trial is currently disabled or unavailable.')
  }

  const now = new Date()
  const periodDays = trialPlan.periodDays || 14
  const maxTransactions = trialPlan.maxTransactions || 50
  const subscriptionEndsAt = new Date(now.getTime() + periodDays * 24 * 60 * 60 * 1000)

  const claimed = await db.client.updateMany({
    where: {
      id: client.id,
      trialRedeemedAt: null,
      subscriptionEndsAt: null,
      subscriptionPlan: 'FREE_TRIAL',
      isFreeTrial: true,
    },
    data: {
      trialRedeemedAt: now,
      subscriptionEndsAt,
      txLimit: maxTransactions,
      txCount: 0,
    },
  })

  if (claimed.count !== 1) {
    throw new PlanRequestError('You have already utilized your introductory Free Trial. Please choose a subscription tier.')
  }

  const updated = await db.client.findUniqueOrThrow({ where: { id: client.id } })
  return { trialPlan, updated, periodDays, maxTransactions }
}

// ─── List Public Plans ──────────────────────────────────────────────

planRouter.get('/history', requireMerchant, async (req: Request, res: Response) => {
  try {
    const page = Number(req.query.page ?? 1)
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
      return res.status(400).json({ ok: false, error: 'Invalid history page' })
    }
    res.setHeader('Cache-Control', 'no-store')
    const history = await getBillingHistory((req as any).client, page)
    return res.json({ ok: true, ...history })
  } catch (error) {
    return sendInternalError(res, error, 'Failed to load billing history')
  }
})

planCatalogRouter.get('/', async (_req: Request, res: Response) => {
  try {
    const plans = await (db.plan as any).findMany({
      where: { isActive: true },
      orderBy: { priceEgp: 'asc' },
    })
    const now = new Date()
    return res.json({ ok: true, plans: plans.map((plan: any) => publicPlanWithOffer(plan, now)) })
  } catch (err: unknown) {
    if (err instanceof PlanRequestError) {
      return res.status(err.status).json({ ok: false, error: err.message })
    }
    return sendInternalError(res, err, 'Failed to list subscription plans')
  }
})

// ─── Activate Free Trial ────────────────────────────────────────────

planRouter.post('/trial/activate', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client

    const { trialPlan, updated, periodDays, maxTransactions } = await activateFreeTrial(client)

    await db.auditLog.create({
      data: {
        action: 'ACTIVATE_TRIAL',
        details: `Merchant ${client.businessName} activated ${periodDays}-day Free Trial with ${maxTransactions} tx limit`,
      },
    }).catch(() => {})

    await db.merchantNotification.create({
      data: {
        clientId: client.id,
        title: 'Free Trial Activated',
        message: `Your ${periodDays}-day free trial with ${maxTransactions} transactions limit is now active!`,
        severity: 'INFO',
      },
    }).catch(() => {})

    return res.json({
      ok: true,
      message: `Free trial activated successfully for ${periodDays} days with ${maxTransactions} transactions limit!`,
      plan: trialPlan,
      client: safeMerchantClient(updated),
    })
  } catch (err: unknown) {
    if (err instanceof PlanRequestError) {
      return res.status(err.status).json({ ok: false, error: err.message })
    }
    return sendInternalError(res, err, 'Failed to activate free trial')
  }
})

// ─── Create Subscription Checkout ───────────────────────────────────

planRouter.get('/special-offers', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const offers = await db.specialOffer.findMany({
      where: { clientId: client.id, status: 'ACTIVE', validUntil: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    })
    return res.json({ ok: true, offers })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to list special offers')
  }
})

planRouter.post('/checkout', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const { planName, senderHandle: initialSender } = req.body

    const normalizedName = String(planName || '').trim().toUpperCase()
    if (!normalizedName) {
      return res.status(400).json({ ok: false, error: 'Please specify a plan name.' })
    }

    // If merchant selects the Free Trial plan, activate directly with 0 EGP cost
    if (normalizedName === 'FREE_TRIAL') {
      const { trialPlan, updated, periodDays, maxTransactions } = await activateFreeTrial(client)

      await db.auditLog.create({
        data: {
          action: 'ACTIVATE_TRIAL',
          details: `Merchant ${client.businessName} activated ${periodDays}-day Free Trial via checkout`,
        },
      }).catch(() => {})

      return res.json({
        ok: true,
        isTrial: true,
        message: `Free trial activated successfully for ${periodDays} days (${maxTransactions} transactions limit)!`,
        plan: trialPlan,
        client: safeMerchantClient(updated),
      })
    }

    if (normalizedName === 'ENTERPRISE') {
      return res.status(400).json({
        ok: false,
        requiresContact: true,
        error: 'Enterprise plan requires custom enterprise onboarding. Please contact Customer Service.',
      })
    }

    const plan = await (db.plan as any).findUnique({ where: { name: normalizedName } })
    if (!plan || !plan.isActive || plan.priceEgp <= 0) {
      return res.status(404).json({ ok: false, error: 'Plan not found or not payable online.' })
    }

    const platformHandle = process.env.PLATFORM_INSTAPAY_HANDLE || 'platform@instapay'
    const platformPaymentUrl =
      process.env.PLATFORM_INSTAPAY_PAYMENT_URL ||
      `https://ipn.eg/S/platform/instapay/SUBSCRIPTION`
    const platformVodafone = await getPlatformVodafoneCash()

    const pricedPlan = publicPlanWithOffer(plan)
    const checkoutPriceEgp = pricedPlan.effectivePriceEgp
    const amountCents = toEgpCents(checkoutPriceEgp)
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000) // 30 minutes TTL
    const explicitSender = typeof initialSender === 'string' && initialSender.trim() ? initialSender.trim() : null
    const effectiveSender = explicitSender || 'pending@instapay'
    const allowPaymentChoice = !explicitSender && Boolean(platformVodafone.number)

    const transaction = await db.transaction.create({
      data: {
        clientId: client.id,
        senderHandle: effectiveSender,
        recipientHandle: platformHandle,
        amountEgp: checkoutPriceEgp,
        amountCents,
        currency: 'EGP',
        status: 'PENDING',
        purpose: 'SUBSCRIPTION',
        subscriptionPlanName: plan.name,
        allowPaymentChoice,
        note: pricedPlan.hasActiveOffer
          ? `Subscription payment for ${plan.name} plan (${pricedPlan.offerLabel || 'promotional offer'})`
          : `Subscription payment for ${plan.name} plan`,
        deepLinkUrl: platformPaymentUrl,
        deepLinkToken: 'platform_sub',
        expiresAt,
      },
    })

    // Calculate trial rollover bonus days if merchant has active trial time remaining
    const now = Date.now()
    const isCurrentlyOnTrial = Boolean(client.isFreeTrial || client.subscriptionPlan === 'FREE_TRIAL')
    let bonusDays = 0
    if (isCurrentlyOnTrial && client.subscriptionEndsAt) {
      const remainingTrialMs = new Date(client.subscriptionEndsAt).getTime() - now
      if (remainingTrialMs > 0) {
        bonusDays = Math.ceil(remainingTrialMs / (24 * 60 * 60 * 1000))
        const trialPlan = await (db.plan as any).findUnique({ where: { name: 'FREE_TRIAL' } })
        if (trialPlan?.periodDays && bonusDays > trialPlan.periodDays) {
          bonusDays = trialPlan.periodDays
        }
      }
    }

    const basePeriodDays = (plan as any).periodDays || 30
    const totalPeriodDays = basePeriodDays + bonusDays
    const startDate = new Date()
    const endDate = new Date(startDate.getTime() + totalPeriodDays * 24 * 60 * 60 * 1000)

    const checkoutUrl = resolveCheckoutUrl(transaction.sessionId)

    return res.json({
      ok: true,
      sessionId: transaction.sessionId,
      amountEgp: transaction.amountEgp,
      senderHandle: transaction.senderHandle,
      platformHandle,
      checkoutUrl,
      basePeriodDays,
      bonusDays,
      periodDays: totalPeriodDays,
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      secondsRemaining: Math.max(0, Math.floor((transaction.expiresAt.getTime() - Date.now()) / 1000)),
      checkout: {
        sessionId: transaction.sessionId,
        planName: plan.name,
        priceEgp: checkoutPriceEgp,
        originalPriceEgp: plan.priceEgp,
        hasActiveOffer: pricedPlan.hasActiveOffer,
        offerLabel: pricedPlan.hasActiveOffer ? pricedPlan.offerLabel : null,
        recipientHandle: platformHandle,
        paymentUrl: platformPaymentUrl,
        senderHandle: transaction.senderHandle,
        status: transaction.status,
        expiresAt: transaction.expiresAt.toISOString(),
        secondsRemaining: Math.max(0, Math.floor((transaction.expiresAt.getTime() - Date.now()) / 1000)),
        basePeriodDays,
        bonusDays,
        periodDays: totalPeriodDays,
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        checkoutUrl,
      },
    })
  } catch (err: unknown) {
    if (err instanceof PlanRequestError) {
      return res.status(err.status).json({ ok: false, error: err.message })
    }
    return sendInternalError(res, err, 'Failed to create subscription checkout')
  }
})

// ─── Update Sender Handle for Subscription Checkout ──────────────────

planRouter.patch('/checkout/:sessionId/sender', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const sessionId = String(req.params.sessionId)
    const { senderHandle } = req.body

    const clean = String(senderHandle || '').trim().toLowerCase().replace(/^@/, '')
    const local = clean.split('@')[0]
    if (!local) {
      return res.status(400).json({ ok: false, error: 'Please specify a valid InstaPay account username or handle' })
    }
    const normalized = `${local}@instapay`

    const tx = await db.transaction.findFirst({
      where: { sessionId, clientId: client.id, purpose: 'SUBSCRIPTION' },
    })

    if (!tx) {
      return res.status(404).json({ ok: false, error: 'Subscription checkout session not found.' })
    }

    if (tx.status !== 'PENDING') {
      return res.status(400).json({ ok: false, error: `Cannot update handle for a ${tx.status.toLowerCase()} session.` })
    }

    const updated = await db.transaction.update({
      where: { id: tx.id },
      data: { senderHandle: normalized },
    })

    return res.json({
      ok: true,
      senderHandle: updated.senderHandle,
      message: 'InstaPay account username updated successfully',
    })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to update InstaPay account handle')
  }
})

// ─── Check Subscription Status ──────────────────────────────────────

planRouter.get('/status/:sessionId', requireMerchant, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const sessionId = String(req.params.sessionId)

    const transaction = await db.transaction.findFirst({
      where: { sessionId, clientId: client.id, purpose: 'SUBSCRIPTION' },
    })

    if (!transaction) {
      return res.status(404).json({ ok: false, error: 'Subscription checkout session not found.' })
    }

    return res.json({
      ok: true,
      transaction: {
        sessionId: transaction.sessionId,
        status: transaction.status,
        planName: transaction.subscriptionPlanName,
        amountEgp: transaction.amountEgp,
        detectedAt: transaction.detectedAt?.toISOString() || null,
      },
    })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to check subscription status')
  }
})

// ─── Enterprise Plan Callback Request ───────────────────────────────

planRouter.post('/enterprise-inquiry', requireMerchant, enterpriseInquiryLimiter, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const { phone, note } = req.body ?? {}

    if (phone !== undefined && phone !== null && typeof phone !== 'string') {
      return res.status(400).json({ ok: false, error: 'Phone number must be text.' })
    }
    if (note !== undefined && note !== null && typeof note !== 'string') {
      return res.status(400).json({ ok: false, error: 'Note must be text.' })
    }

    const cleanPhone = (typeof phone === 'string' ? phone : (client.whatsappNumber || '')).trim()
    const cleanNote = (typeof note === 'string' ? note : '').trim()

    if (cleanPhone.length > 32) {
      return res.status(400).json({ ok: false, error: 'Phone number must be 32 characters or fewer.' })
    }
    if (cleanNote.length > 500) {
      return res.status(400).json({ ok: false, error: 'Note must be 500 characters or fewer.' })
    }

    const settings = await getPublicSiteSettings().catch(() => ({ ...defaultSiteSettings }))
    const businessName = String(client.businessName || 'Unknown Merchant')
    const merchantEmail = String(client.email || 'Unknown Email')
    const currentPlan = String(client.subscriptionPlan || 'N/A')

    const detailParts = [
      `Merchant: ${businessName} (${merchantEmail})`,
      `Client ID: ${client.id}`,
      `Plan: ${currentPlan}`,
      ...(cleanPhone ? [`Phone: ${cleanPhone}`] : []),
      ...(cleanNote ? [`Note: ${cleanNote}`] : []),
    ]

    await db.auditLog.create({
      data: {
        action: 'ENTERPRISE_CALLBACK_REQUESTED',
        details: detailParts.join(' | '),
      },
    })

    const subject = `Enterprise Callback Request — ${businessName}`
    const text = [
      'A merchant requested an Enterprise Plan callback.',
      '',
      `Business: ${businessName}`,
      `Email: ${merchantEmail}`,
      `Client ID: ${client.id}`,
      `Current Plan: ${currentPlan}`,
      ...(cleanPhone ? [`Phone / WhatsApp: ${cleanPhone}`] : []),
      ...(cleanNote ? [`Note: ${cleanNote}`] : []),
    ].join('\n')

    const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px 16px;background-color:#f8fafc;font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
    <tr>
      <td style="padding:24px 28px;">
        <p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:#d97706;">NilePay Enterprise</p>
        <h1 style="margin:0 0 16px;font-size:20px;line-height:28px;font-weight:700;color:#0f172a;">Enterprise Callback Request</h1>
        <table role="presentation" width="100%" cellpadding="6" cellspacing="0" border="0" style="font-size:14px;color:#334155;border-collapse:collapse;">
          <tr><td style="width:140px;color:#64748b;font-weight:600;border-bottom:1px solid #f1f5f9;">Business</td><td style="border-bottom:1px solid #f1f5f9;">${escapeHtml(businessName)}</td></tr>
          <tr><td style="color:#64748b;font-weight:600;border-bottom:1px solid #f1f5f9;">Email</td><td style="border-bottom:1px solid #f1f5f9;">${escapeHtml(merchantEmail)}</td></tr>
          <tr><td style="color:#64748b;font-weight:600;border-bottom:1px solid #f1f5f9;">Client ID</td><td style="font-family:monospace;border-bottom:1px solid #f1f5f9;">${escapeHtml(String(client.id))}</td></tr>
          <tr><td style="color:#64748b;font-weight:600;border-bottom:1px solid #f1f5f9;">Current Plan</td><td style="border-bottom:1px solid #f1f5f9;">${escapeHtml(currentPlan)}</td></tr>
          ${cleanPhone ? `<tr><td style="color:#64748b;font-weight:600;border-bottom:1px solid #f1f5f9;">Phone / WhatsApp</td><td style="font-family:monospace;border-bottom:1px solid #f1f5f9;">${escapeHtml(cleanPhone)}</td></tr>` : ''}
          ${cleanNote ? `<tr><td style="color:#64748b;font-weight:600;">Note</td><td>${escapeHtml(cleanNote)}</td></tr>` : ''}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`

    let emailSent = false
    try {
      emailSent = await sendApplicationEmail({
        to: settings.supportEmail,
        subject,
        html,
        text,
      })
    } catch (emailErr) {
      console.warn('[enterprise-inquiry] Support email failed after audit log persisted:', emailErr)
    }

    return res.json({
      ok: true,
      emailSent,
      message: 'Callback request submitted. Our team will reach out shortly.',
    })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to submit callback request')
  }
})
