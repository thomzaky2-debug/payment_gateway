import { Router, Request, Response } from 'express'
import { db } from '../db.js'
import { getCheckoutSession } from '../services/checkoutService.js'
import { normalizeHandle } from '../services/matcherService.js'
import { sendInternalError } from '../lib/safeError.js'
import { normalizeEgyptMobile } from '../lib/egyptMobile.js'
import { parseVodafoneCashPaymentLink } from '../lib/vodafoneCashPaymentLink.js'
import { getPlatformVodafoneCash, resolveCheckoutUrl } from '../lib/platformPayment.js'

export const checkoutRouter = Router()

/**
 * Public endpoint consumed by customer hosted checkout page
 */
checkoutRouter.get('/:sessionId', async (req: Request, res: Response) => {
  try {
    res.setHeader('Cache-Control', 'no-store')
    const sessionId = String(req.params.sessionId)
    const tx = await getCheckoutSession(sessionId)

    if (!tx) {
      return res.status(404).json({ ok: false, error: 'Checkout session not found' })
    }

    const merchantTtlMin = (tx.client as any)?.checkoutTtlMin || 10
    const maxTtlSec = tx.purpose === 'SUBSCRIPTION' ? 30 * 60 : merchantTtlMin * 60
    const now = Date.now()
    const expiresAtMs = new Date(tx.expiresAt).getTime()
    let secondsRemaining = Math.max(0, Math.ceil((expiresAtMs - now) / 1000))
    const currentStatus = tx.status

    if (secondsRemaining > maxTtlSec) {
      secondsRemaining = maxTtlSec
    }

    // The hosted page must not reveal where to send money until the customer has
    // confirmed the account they will pay from. Integrations that never open the
    // page read deepLinkUrl from the create response, which is unchanged.
    const payerConfirmed =
      !tx.allowPaymentChoice &&
      typeof tx.senderHandle === 'string' &&
      tx.senderHandle.trim().length > 0 &&
      tx.senderHandle !== 'pending@instapay' &&
      tx.senderHandle !== 'pending@vodafone'

    let basePeriodDays = 30
    let bonusDays = 0
    let periodDays = 30
    let bundleInfo: { name: string; displayName: string; extraTx: number; priceEgp: number } | null = null

    if (tx.subscriptionPlanName) {
      if (tx.subscriptionPlanName.startsWith('BUNDLE:')) {
        const bundleName = tx.subscriptionPlanName.replace('BUNDLE:', '')
        const bundle = await (db as any).topUpBundle.findUnique({ where: { name: bundleName } })
        if (bundle) {
          bundleInfo = {
            name: bundle.name,
            displayName: bundle.displayName,
            extraTx: bundle.extraTx,
            priceEgp: bundle.priceEgp,
          }
        }
      } else {
        const plan = await (db.plan as any).findUnique({ where: { name: tx.subscriptionPlanName } })
        if (plan?.periodDays) {
          basePeriodDays = plan.periodDays
          periodDays = plan.periodDays
        }
        const clientObj = tx.client as any
        if (clientObj && (clientObj.isFreeTrial || clientObj.subscriptionPlan === 'FREE_TRIAL') && clientObj.subscriptionEndsAt) {
          const remainingTrialMs = Math.max(0, new Date(clientObj.subscriptionEndsAt).getTime() - (tx.createdAt ? new Date(tx.createdAt).getTime() : Date.now()))
          bonusDays = Math.ceil(remainingTrialMs / (24 * 60 * 60 * 1000))
          const trialPlan = await (db.plan as any).findUnique({ where: { name: 'FREE_TRIAL' } })
          if (trialPlan?.periodDays && bonusDays > trialPlan.periodDays) {
            bonusDays = trialPlan.periodDays
          }
          periodDays = basePeriodDays + bonusDays
        }
      }
    }
    const startDate = tx.createdAt ? tx.createdAt.toISOString() : new Date().toISOString()
    const endDate = new Date(new Date(startDate).getTime() + periodDays * 24 * 60 * 60 * 1000).toISOString()

    const checkoutUrl = resolveCheckoutUrl(tx.sessionId)
    const hasVodafoneWallet = tx.purpose === 'SUBSCRIPTION'
      ? Boolean((await getPlatformVodafoneCash()).number)
      : Boolean(tx.client.vodafoneCashNumber)

    let merchantWebsiteUrl: string | null = null
    const clientWebhookUrl = (tx.client as any)?.webhookUrl
    if (clientWebhookUrl && typeof clientWebhookUrl === 'string') {
      try {
        const u = new URL(clientWebhookUrl)
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          merchantWebsiteUrl = `${u.protocol}//${u.host}`
        }
      } catch {}
    }

    return res.json({
      ok: true,
      checkout: {
        sessionId: tx.sessionId,
        businessName: tx.client.businessName,
        profileImageData: (tx.client as any)?.profileImageData ?? null,
        merchantWebsiteUrl,
        returnUrl: tx.returnUrl ?? null,
        recipientHandle: tx.recipientHandle,
        senderHandle: tx.senderHandle,
        paymentMethod: tx.paymentMethod,
        requiresPaymentSelection: tx.allowPaymentChoice,
        canChoosePaymentMethod: currentStatus === 'PENDING' && tx.allowPaymentChoice && !tx.paymentMethodSelectedAt && hasVodafoneWallet,
        amountEgp: tx.amountEgp,
        // Exact amount that will be collected, normalised to piasters.
        amountChargedEgp: (tx.amountCents ?? Math.round(Number(tx.amountEgp) * 100)) / 100,
        amountChargedCents: tx.amountCents ?? Math.round(Number(tx.amountEgp) * 100),
        currency: tx.currency,
        status: currentStatus,
        deepLinkUrl: payerConfirmed ? tx.deepLinkUrl : '',
        requiresSenderHandle: !payerConfirmed,
        expiresAt: new Date(expiresAtMs).toISOString(),
        secondsRemaining,
        checkoutTtlMin: merchantTtlMin,
        // The payer has no business seeing the merchant's bank reference once
        // the transfer is matched; the merchant's own authenticated views keep it.
        detectedRef: currentStatus === 'PENDING' ? tx.detectedRef : null,
        // The customer screen reports what arrived against what was due; without
        // these two fields it renders 0.00 received on an underpaid/overpaid
        // checkout.
        detectedAmountEgp: tx.detectedAmountEgp ?? null,
        detectedAmountCents: tx.detectedAmountCents ?? null,
        detectedAt: tx.detectedAt?.toISOString() ?? null,
        purpose: tx.purpose,
        productCategory: tx.productCategory,
        items: tx.items ?? null,
        itemsCount: Array.isArray(tx.items)
          ? (tx.items as any[]).reduce((sum: number, it: any) => sum + (Number(it?.quantity) || 1), 0)
          : 0,
        subtotalEgp: Array.isArray(tx.items)
          ? Math.round(
              (tx.items as any[]).reduce(
                (sum: number, it: any) =>
                  sum + (Number(it?.totalPrice) || (Number(it?.quantity) || 1) * (Number(it?.unitPrice) || 0)),
                0
              ) * 100
            ) / 100
          : tx.amountEgp,
        subscriptionPlanName: tx.subscriptionPlanName,
        bundleInfo,
        basePeriodDays,
        bonusDays,
        periodDays,
        startDate,
        endDate,
        checkoutUrl,
      },
    })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to retrieve checkout session')
  }
})

/**
 * Allows the customer to set or update the InstaPay account handle they will pay from
 */
checkoutRouter.patch('/:sessionId/sender', async (req: Request, res: Response) => {
  try {
    const sessionId = String(req.params.sessionId)
    const { senderHandle } = req.body

    if (!senderHandle || typeof senderHandle !== 'string') {
      return res.status(400).json({ ok: false, error: 'InstaPay account username is required' })
    }

    const tx = await db.transaction.findUnique({
      where: { sessionId },
    })

    if (!tx) {
      return res.status(404).json({ ok: false, error: 'Checkout session not found' })
    }

    if (tx.status !== 'PENDING' || tx.paymentMethod === 'VODAFONE_CASH') {
      return res.status(400).json({ ok: false, error: `Cannot update handle for session in ${tx.status} status` })
    }
    if (new Date(tx.expiresAt).getTime() <= Date.now()) {
      return res.status(400).json({ ok: false, error: 'Checkout session has expired' })
    }

    const clean = senderHandle.trim().toLowerCase().replace(/^@/, '')
    const local = clean.split('@')[0]
    if (!local || !/^[a-zA-Z0-9._\-\u0600-\u06FF\s]{2,60}$/.test(local)) {
      return res.status(400).json({
        ok: false,
        error: 'InstaPay handle must be 2-60 characters and contain valid letters, numbers, or symbols',
      })
    }
    const normalized = normalizeHandle(local)

    // Prevent an attacker from claiming a payer handle that is already bound to
    // another active pending checkout for the same merchant.
    if (typeof (db.transaction as any).findFirst === 'function') {
      const conflictingPending = await db.transaction.findFirst({
        where: {
          clientId: tx.clientId,
          status: 'PENDING',
          senderHandle: normalized,
          id: { not: tx.id },
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      })
      if (conflictingPending) {
        return res.status(409).json({
          ok: false,
          error: 'Another active checkout session is already awaiting payment from this InstaPay handle.',
        })
      }
    }

    if (typeof (db.transaction as any).updateMany === 'function') {
      const result = await db.transaction.updateMany({
        where: { id: tx.id, status: 'PENDING', paymentMethod: 'INSTAPAY', expiresAt: { gt: new Date() } },
        data: { senderHandle: normalized, allowPaymentChoice: false },
      })
      if (result.count === 0) {
        return res.status(409).json({ ok: false, error: 'Cannot update handle for a session that is no longer pending' })
      }
      return res.json({
        ok: true,
        senderHandle: normalized,
        deepLinkUrl: tx.deepLinkUrl,
        message: 'InstaPay account username updated successfully',
      })
    }

    const updated = await db.transaction.update({
      where: { sessionId },
      data: { senderHandle: normalized },
    })

    return res.json({
      ok: true,
      senderHandle: updated.senderHandle,
      deepLinkUrl: updated.deepLinkUrl,
      message: 'InstaPay account username updated successfully',
    })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to update sender account username')
  }
})

checkoutRouter.patch('/:sessionId/vodafone-cash', async (req: Request, res: Response) => {
  const phone = normalizeEgyptMobile(req.body?.senderPhone)
  if (!phone) return res.status(400).json({ ok: false, error: 'Enter a valid Egyptian mobile wallet number.' })
  try {
    const now = new Date()
    const tx = await getCheckoutSession(String(req.params.sessionId))
    if (!tx) return res.status(404).json({ ok: false, error: 'Checkout session not found' })
    if (tx.purpose === 'SUBSCRIPTION') {
      const platformVodafone = await getPlatformVodafoneCash()
      if (!platformVodafone.number) {
        return res.status(400).json({ ok: false, error: 'Vodafone Cash is unavailable for platform billing.' })
      }
      const changed = await db.transaction.updateMany({
        where: {
          id: tx.id, purpose: 'SUBSCRIPTION',
          paymentMethod: 'INSTAPAY', allowPaymentChoice: true, paymentMethodSelectedAt: null,
          status: 'PENDING', expiresAt: { gt: now },
        },
        data: {
          paymentMethod: 'VODAFONE_CASH', paymentMethodSelectedAt: now, allowPaymentChoice: false,
          senderHandle: phone, recipientHandle: platformVodafone.number, deepLinkUrl: platformVodafone.deepLinkUrl,
        },
      })
      if (!changed.count) return res.status(409).json({ ok: false, error: 'Payment selection is no longer available. Reload checkout.' })
      return res.json({
        ok: true,
        senderHandle: phone,
        recipientHandle: platformVodafone.number,
        paymentMethod: 'VODAFONE_CASH',
        deepLinkUrl: platformVodafone.deepLinkUrl,
      })
    }
    const number = tx.client.vodafoneCashNumber
    const configuredLink = tx.client.vodafoneCashPaymentUrl
    const deepLinkUrl = parseVodafoneCashPaymentLink(configuredLink) ?? ''
    if (!number) {
      return res.status(400).json({ ok: false, error: 'Vodafone Cash is unavailable for this merchant.' })
    }
    const changed = await db.transaction.updateMany({
      where: {
        id: tx.id, purpose: 'CHECKOUT', subscriptionPlanName: null,
        paymentMethodSelectedAt: null,
        status: 'PENDING', expiresAt: { gt: now },
        OR: [
          { paymentMethod: 'INSTAPAY', allowPaymentChoice: true },
          { paymentMethod: 'VODAFONE_CASH', allowPaymentChoice: false, senderHandle: 'pending@vodafone' },
        ],
        client: { vodafoneCashNumber: number, vodafoneCashPaymentUrl: configuredLink },
      },
      data: {
        paymentMethod: 'VODAFONE_CASH', paymentMethodSelectedAt: now, allowPaymentChoice: false,
        senderHandle: phone, recipientHandle: number, deepLinkUrl,
      },
    })
    if (!changed.count) return res.status(409).json({ ok: false, error: 'Payment selection is no longer available. Reload checkout.' })
    return res.json({ ok: true, senderHandle: phone, recipientHandle: number, paymentMethod: 'VODAFONE_CASH', deepLinkUrl })
  } catch (err) {
    return sendInternalError(res, err, 'Could not select Vodafone Cash')
  }
})
