import type { Client, DetectorDevice } from '@prisma/client'
import { createHash } from 'node:crypto'
import { db } from '../db.js'
import { normalizeEgyptMobile } from '../lib/egyptMobile.js'
import { confirmOrdinaryCheckout } from './settlementService.js'
import { kickWebhookWorker } from '../workers/webhookRetryWorker.js'
import { emitCheckoutUpdate } from './notificationService.js'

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
    const candidates = await tx.transaction.findMany({
      where: {
        clientId: client.id, paymentMethod, recipientHandle: wallet, senderHandle: sender, amountCents,
        purpose: 'CHECKOUT', expiresAt: { gt: transactionTime },
        paymentMethodSelectedAt: { lt: new Date(transactionTime.getTime() + 60_000) },
      },
      take: 2, select: { id: true, sessionId: true, status: true, expiresAt: true },
    })
    const [onlyCandidate] = candidates
    const candidate = candidates.length === 1 && onlyCandidate.status === 'PENDING' && onlyCandidate.expiresAt > now
      ? onlyCandidate : null
    const amountEgp = amountCents / 100

    if (candidate && incomingEvent) {
      return {
        status: 'MATCHED' as const,
        candidateId: candidate.id,
        incomingEventId: incomingEvent.id,
        eventKey,
        amountEgp,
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
