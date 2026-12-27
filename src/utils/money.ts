/**
 * One rule for showing money anywhere in the interface: the number first, then
 * the currency, localised. Arabic uses the same wording the merchant has already
 * seen in the review attach picker ("150.00 جنيه"); English keeps "EGP".
 *
 * Formatting only. Nothing here changes a stored amount, a rounding decision or
 * a validation rule.
 */

const AMOUNT_FORMAT = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** The number on its own, with two decimals and thousands separators. */
export function formatAmount(amount: number | string | null | undefined): string {
  const value = typeof amount === 'string' ? Number(amount) : amount
  if (value == null || !Number.isFinite(value)) return AMOUNT_FORMAT.format(0)
  return AMOUNT_FORMAT.format(value)
}

/** The currency word for the active language. */
export function currencyLabel(isRtl: boolean): string {
  return isRtl ? 'جنيه' : 'EGP'
}

/**
 * "1,250.00 EGP" in English, "1,250.00 جنيه" in Arabic.
 *
 * The pair is wrapped in a Unicode isolate so the number always sits first even
 * when the surrounding block resolves to the other direction: without it the
 * currency can jump ahead of the number in right-to-left layouts.
 */
export function formatMoney(amount: number | string | null | undefined, isRtl: boolean): string {
  const pair = `${formatAmount(amount)} ${currencyLabel(isRtl)}`
  return isRtl ? `\u2067${pair}\u2069` : pair
}
