import type { Client, DetectorDevice } from '@prisma/client'
import { createHash } from 'node:crypto'
import { db } from '../db.js'
import { normalizeEgyptMobile } from '../lib/egyptMobile.js'
import { toEgpCents } from '../lib/money.js'
import { confirmOrdinaryCheckout } from './settlementService.js'
import { kickWebhookWorker } from '../workers/webhookRetryWorker.js'
import { emitCheckoutUpdate } from './notificationService.js'
import { decideAmountDiscrepancy } from '../policies/amountPolicy.js'
import { flagCheckoutForReview } from './checkoutReviewService.js'

export async function recordVodafoneCashReceipt(
  client: Client,
  device: DetectorDevice,
  input: Record<string, unknown>,
) {
  const sender = normalizeEgyptMobile(input.senderPhone)
  const recipient = normalizeEgyptMobile(input.recipientPhone)
  const { reference, amountCents, occurredAt } = input
  const transactionTime = typeof occurredAt === 'string' ? new Date(occurredAt) : new Date(NaN)
  const now = new Date()
  if (!sender || (input.recipientPhone != null && !recipient) ||
      typeof reference !== 'string' || !/^\d{12}$/.test(reference) ||
      typeof amountCents !== 'number' || !Number.isInteger(amountCents) || amountCents < 1 || amountCents > 1_000_000_000 ||
      !Number.isFinite(transactionTime.getTime()) || transactionTime.getTime() > now.getTime() + 60_000) {
    return 'INVALID' as const
  }
  if (transactionTime.getTime() < now.getTime() - 7 * 86_400_000) return 'IGNORED' as const

  const outcome = await db.$transaction(async tx => {
    const merchant = await tx.client.findUnique({ where: { id: client.id } })
    const wallet = merchant?.vodafoneCashNumber
    if (!merchant?.isActive || merchant.approvalStatus !== 'APPROVED' || !wallet ||
        (recipient && recipient !== wallet) || (!recipient && merchant.vodafoneCashDeviceId !== device.deviceId)) {
      return { status: 'IGNORED' as const }
    }
    if (!(await tx.detectorDevice.findFirst({ where: { id: device.id, clientId: client.id, revokedAt: null }, select: { id: true } }))) {
      return { status: 'IGNORED' as const }
    }
    const paymentMethod = 'VODAFONE_CASH'
    const eventKey = createHash('sha256').update(`vodafone-cash|${wallet}|${reference}`).digest('hex')
    const receipt = await tx.incomingPaymentEvent.createMany({
      skipDuplicates: true,
      data: [{
        clientId: client.id, eventKey,
        paymentMethod, reference, senderHandle: sender, amountCents, occurredAt: transactionTime,
      }],
    })
    if (!receipt.count) return { status: 'DUPLICATE' as const }

    const incomingEvent = await tx.incomingPaymentEvent.findUnique({
      where: { eventKey },
      select: { id: true },
    })

    // The provider message gives time to the minute. Treat that minute as an
    // interval and leave any ambiguity to the merchant's wallet history.
    const identityWhere = {
      clientId: client.id, paymentMethod, recipientHandle: wallet, senderHandle: sender,
      purpose: 'CHECKOUT' as const, expiresAt: { gt: transactionTime },
      paymentMethodSelectedAt: { lt: new Date(transactionTime.getTime() + 60_000) },
    }
    const candidateSelect = { id: true, sessionId: true, status: true, expiresAt: true, amountCents: true, amountEgp: true }

    // Exact amount first: a receipt that matches its checkout settles directly.
    const exactCandidates = await tx.transaction.findMany({
      where: { ...identityWhere, amountCents },
      take: 2, select: candidateSelect,
    })
    const [onlyExactCandidate] = exactCandidates
    let candidate = exactCandidates.length === 1 && onlyExactCandidate.status === 'PENDING' && onlyExactCandidate.expiresAt > now
      ? onlyExactCandidate : null
    let isMismatchedAmount = false

    // Same wallet, different amount: a single open checkout can still own the
    // receipt, exactly like InstaPay's payer-handle fallback. The merchant's
    // precision policy then decides whether it settles or goes to review.
    if (!candidate) {
      // Open and expired attempts only. A settled checkout cannot make the
      // receipt ambiguous, but an expired attempt that overlaps the receipt's
      // minute still can, so the fallback never picks the newer checkout alone.
      const walletCandidates = await tx.transaction.findMany({
        where: { ...identityWhere, status: { in: ['PENDING', 'EXPIRED'] } },
        take: 2, select: candidateSelect,
      })
      const [onlyWalletCandidate] = walletCandidates
      if (
        walletCandidates.length === 1 &&
        onlyWalletCandidate.status === 'PENDING' &&
        onlyWalletCandidate.expiresAt > now
      ) {
        candidate = onlyWalletCandidate
        isMismatchedAmount = true
      }
    }
    const amountEgp = amountCents / 100

    if (candidate && incomingEvent) {
      return {
        status: 'MATCHED' as const,
        candidateId: candidate.id,
        sessionId: candidate.sessionId,
        incomingEventId: incomingEvent.id,
        eventKey,
        amountEgp,
        isMismatchedAmount,
        requestedAmountCents: candidate.amountCents ?? toEgpCents(candidate.amountEgp),
      }
    }

    await tx.mismatchedPayment.create({
      data: { clientId: client.id, paymentMethod, senderHandle: sender, amountEgp, amountCents, reference },
    })
    await tx.incomingPaymentEvent.update({
      where: { eventKey },
      data: { result: 'UNMATCHED', sessionId: null },
    })
    return { status: 'UNMATCHED' as const }
  }, { isolationLevel: 'Serializable' })

  if (outcome.status !== 'MATCHED') {
    return outcome.status
  }

  // Same amount-precision policy as InstaPay: settle inside the merchant's
  // tolerance, otherwise park the checkout in UNDERPAID/OVERPAID for Review.
  const requestedAmountCents = outcome.requestedAmountCents
  if (outcome.isMismatchedAmount && amountCents !== requestedAmountCents) {
    const decision = decideAmountDiscrepancy(client, requestedAmountCents, amountCents)
    if (decision.outcome === 'UNDERPAID' || decision.outcome === 'OVERPAID') {
      const flagged = await flagCheckoutForReview({
        client,
        transactionId: outcome.candidateId,
        paymentMethod: 'VODAFONE_CASH',
        sourceStatuses: ['PENDING'],
        reviewStatus: decision.outcome,
        webhookEvent: decision.outcome === 'UNDERPAID' ? 'payment.underpaid' : 'payment.overpaid',
        incomingEventId: outcome.incomingEventId,
        senderHandle: sender,
        reference,
        detectedAt: now,
        detectedAmountEgp: outcome.amountEgp,
        detectedAmountCents: amountCents,
      })
      // The checkout settled under us: fall through and keep the receipt visible
      // in the review queue as an unmatched payment instead of dropping it.
      if (flagged) return decision.outcome
    } else {
      console.log(
        amountCents < requestedAmountCents
          ? `[vodafone-cash] Underpayment of ${decision.shortageEgp.toFixed(2)} EGP is within agreed merchant precision tolerance (${decision.toleranceEgp.toFixed(2)} EGP). Auto-confirming session ${outcome.sessionId}`
          : `[vodafone-cash] Overpayment of +${decision.excessEgp.toFixed(2)} EGP auto-accepted per merchant policy. Auto-confirming session ${outcome.sessionId}`
      )
    }
  }

  const settlement = await confirmOrdinaryCheckout({
    transactionId: outcome.candidateId,
    clientId: client.id,
    allowedStatuses: ['PENDING'],
    paymentMethod: 'VODAFONE_CASH',
    incomingEventId: outcome.incomingEventId,
    senderHandle: sender,
    detectedRef: reference,
    detectedAt: now,
    detectedAmountEgp: outcome.amountEgp,
    detectedAmountCents: amountCents,
  })

  if (settlement?.newlyConfirmed) {
    const updatedTx = settlement.transaction
    void kickWebhookWorker()
    emitCheckoutUpdate({
      sessionId: updatedTx.sessionId,
      status: 'CONFIRMED',
      amountEgp: updatedTx.amountEgp,
      detectedAmountEgp: updatedTx.detectedAmountEgp,
      senderHandle: updatedTx.senderHandle,
      detectedRef: updatedTx.detectedRef,
      detectedAt: updatedTx.detectedAt?.toISOString() ?? null,
    })
    return 'CONFIRMED' as const
  }

  await db.mismatchedPayment.create({
    data: {
      clientId: client.id,
      paymentMethod: 'VODAFONE_CASH',
      senderHandle: sender,
      amountEgp: outcome.amountEgp,
      amountCents,
      reference,
    },
  })
  await db.incomingPaymentEvent.update({
    where: { eventKey: outcome.eventKey },
    data: { result: 'UNMATCHED', sessionId: null },
  })
  return 'UNMATCHED' as const
}
