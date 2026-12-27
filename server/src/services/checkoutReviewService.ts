import type { Client, Transaction } from '@prisma/client'
import { db } from '../db.js'
import { emitCheckoutUpdate } from './notificationService.js'
import { enqueueWebhookOutbox } from './settlementService.js'
import { kickWebhookWorker } from '../workers/webhookRetryWorker.js'

/**
 * Review-queue handling shared by every payment rail.
 *
 * InstaPay and Vodafone Cash receipts arrive through different services, but a
 * receipt that does not match its checkout exactly has to end up in the same
 * reviewable state on both, so the transition lives here.
 */

export interface FlagCheckoutForReviewInput {
  client: Client
  transactionId: string
  paymentMethod: 'INSTAPAY' | 'VODAFONE_CASH'
  /** Statuses the checkout may be in when the receipt arrives. */
  sourceStatuses: string[]
  reviewStatus: 'UNDERPAID' | 'OVERPAID'
  webhookEvent: 'payment.underpaid' | 'payment.overpaid'
  incomingEventId?: string | null
  senderHandle?: string
  reference?: string | null
  detectedAt: Date
  detectedAmountEgp: number
  detectedAmountCents: number
}

/**
 * Moves an open checkout into UNDERPAID/OVERPAID so the merchant can confirm or
 * reject it from Review. The status change, the incoming-event result and the
 * webhook intent commit together. Returns null when the checkout was already
 * settled by someone else, so the caller can keep the payment visible instead of
 * dropping it.
 */
export async function flagCheckoutForReview(input: FlagCheckoutForReviewInput): Promise<Transaction | null> {
  if (input.sourceStatuses.length === 0) {
    throw new Error('At least one source status is required to flag a checkout for review')
  }

  const updated = await db.$transaction(async (txDb) => {
    const changed = await txDb.transaction.updateMany({
      where: {
        id: input.transactionId,
        clientId: input.client.id,
        paymentMethod: input.paymentMethod,
        status: { in: input.sourceStatuses },
      },
      data: {
        status: input.reviewStatus,
        detectedRef: input.reference ?? null,
        detectedAt: input.detectedAt,
        detectedAmountEgp: input.detectedAmountEgp,
        detectedAmountCents: input.detectedAmountCents,
      },
    })
    if (changed.count !== 1) return null

    const row = await txDb.transaction.findUniqueOrThrow({ where: { id: input.transactionId } })
    if (input.incomingEventId) {
      await txDb.incomingPaymentEvent.update({
        where: { id: input.incomingEventId, clientId: input.client.id, result: 'PROCESSING' },
        data: { result: input.reviewStatus, sessionId: row.sessionId },
      })
    }
    await enqueueWebhookOutbox(txDb, row, input.client, input.webhookEvent)
    return row
  })

  if (!updated) return null

  emitCheckoutUpdate({
    sessionId: updated.sessionId,
    status: input.reviewStatus,
    amountEgp: updated.amountEgp,
    detectedAmountEgp: updated.detectedAmountEgp,
    senderHandle: updated.senderHandle,
    detectedRef: updated.detectedRef,
    detectedAt: updated.detectedAt?.toISOString() ?? null,
  })

  void kickWebhookWorker()

  return updated
}
