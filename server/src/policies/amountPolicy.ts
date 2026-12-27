import type { Client } from '@prisma/client'
import { toEgpCents, fromEgpCents } from '../lib/money.js'

/**
 * The merchant's amount-precision policy.
 *
 * InstaPay and Vodafone Cash receipts arrive through different services, but a
 * receipt that does not match its checkout exactly is judged the same way on
 * both rails, so the decision lives here instead of being reimplemented per
 * payment method.
 */

export type AmountDiscrepancyOutcome = 'AUTO_ACCEPT' | 'UNDERPAID' | 'OVERPAID'

export interface AmountDiscrepancyDecision {
  outcome: AmountDiscrepancyOutcome
  shortageEgp: number
  excessEgp: number
  toleranceEgp: number
  maxExcessEgp: number | null
}

export type MerchantAmountPolicy = Pick<
  Client,
  'underpaidToleranceEnabled' | 'underpaidToleranceEgp' | 'autoAcceptOverpaid' | 'overpaidMaxExcessEgp'
>

/**
 * AUTO_ACCEPT means settle the checkout as paid; UNDERPAID/OVERPAID mean the
 * merchant decides from the review queue.
 */
export function decideAmountDiscrepancy(
  client: MerchantAmountPolicy,
  requestedAmountCents: number,
  receivedAmountCents: number,
): AmountDiscrepancyDecision {
  const toleranceEgp = client.underpaidToleranceEnabled ? (client.underpaidToleranceEgp ?? 0) : 0
  const maxExcessEgp = client.overpaidMaxExcessEgp ?? null

  if (receivedAmountCents < requestedAmountCents) {
    const shortageCents = requestedAmountCents - receivedAmountCents
    const shortageEgp = fromEgpCents(shortageCents) ?? 0
    const withinTolerance = client.underpaidToleranceEnabled && shortageCents <= toEgpCents(toleranceEgp)
    return {
      outcome: withinTolerance ? 'AUTO_ACCEPT' : 'UNDERPAID',
      shortageEgp,
      excessEgp: 0,
      toleranceEgp,
      maxExcessEgp,
    }
  }

  const excessCents = receivedAmountCents - requestedAmountCents
  const excessEgp = fromEgpCents(excessCents) ?? 0
  const autoAccept = client.autoAcceptOverpaid ?? true
  const isWithinLimit = maxExcessEgp == null || excessEgp <= maxExcessEgp

  return {
    outcome: autoAccept && isWithinLimit ? 'AUTO_ACCEPT' : 'OVERPAID',
    shortageEgp: 0,
    excessEgp,
    toleranceEgp,
    maxExcessEgp,
  }
}
