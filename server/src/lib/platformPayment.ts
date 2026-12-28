import { normalizeEgyptMobile } from './egyptMobile.js'
import { parseVodafoneCashPaymentLink } from './vodafoneCashPaymentLink.js'
import { defaultSiteSettings, getPublicSiteSettings } from '../services/publicSiteSettings.js'

/**
 * Resolves the hosted checkout URL without fabricating a `checkout.` subdomain
 * that may not exist in DNS. Only honors CHECKOUT_SUBDOMAIN_URL when explicitly set.
 */
export function resolveCheckoutUrl(sessionId: string): string {
  const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, '')
  const checkoutBase = (process.env.CHECKOUT_SUBDOMAIN_URL || clientUrl).replace(/\/+$/, '')
  return `${checkoutBase}/pay/${sessionId}`
}

/**
 * Resolves the platform's Vodafone Cash receiving wallet for subscription and
 * bundle billing. Falls back to the configured public support WhatsApp number
 * when PLATFORM_VODAFONE_CASH_NUMBER is not explicitly set.
 */
export async function getPlatformVodafoneCash(): Promise<{ number: string | null; deepLinkUrl: string }> {
  const explicit = normalizeEgyptMobile(process.env.PLATFORM_VODAFONE_CASH_NUMBER)
  let number = explicit
  if (!number) {
    const settings = await getPublicSiteSettings().catch(() => defaultSiteSettings)
    number = normalizeEgyptMobile(settings.whatsappNumber)
  }
  const deepLinkUrl = parseVodafoneCashPaymentLink(process.env.PLATFORM_VODAFONE_CASH_PAYMENT_URL) ?? ''
  return { number, deepLinkUrl }
}
