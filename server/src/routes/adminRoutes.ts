import { Router, Request, Response, NextFunction } from 'express'
import { db } from '../db.js'
import {
  createOwnerSessionToken,
  generateMerchantKeys,
  hashToken,
  isSessionSteppedUp,
  markSessionSteppedUp,
  OWNER_SESSION_COOKIE_NAME,
  revokeAllMerchantSessions,
  revokeSessionToken,
  timingSafeCompare,
} from '../services/authService.js'
import { emitCheckoutUpdate } from '../services/notificationService.js'
import { forwardToClientWebhook } from '../services/webhookService.js'
import { createRateLimiter, createRateLimiterWithKey } from '../lib/rateLimiter.js'
import { requireAdmin } from '../middleware/requireAdmin.js'
import { sendMerchantApprovalEmail } from '../lib/emailDelivery.js'
import { clearOwnerSessionCookie, setOwnerSessionCookie } from '../lib/authCookies.js'
import { getRequestAuthToken, getRequestIp } from '../middleware/authToken.js'
import { confirmTransactionAsOwner } from '../services/settlementService.js'
import { verifyTotp } from '../lib/totp.js'
import { normalizeEmail } from '../lib/emailDelivery.js'
import { encryptCredential, decryptCredential } from '../lib/credentialCrypto.js'
import { sendInternalError } from '../lib/safeError.js'
import { kickWebhookWorker } from '../workers/webhookRetryWorker.js'
import { getWebhookDeliveryHealth } from '../services/webhookHealth.js'

import { sendAdminNotification, emitAdminNotificationBatch, NotificationInputError, presentNotificationAudit } from '../services/adminNotificationService.js'

export const adminRouter = Router()
import { getPublicSiteSettings, validateSiteSettings } from '../services/publicSiteSettings.js'

adminRouter.get('/public-site-settings', requireAdmin, async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  try { res.json(await getPublicSiteSettings()) }
  catch (err) { sendInternalError(res, err, 'Unable to load website settings') }
})

adminRouter.put('/public-site-settings', requireAdmin, requireAdminStepUp, createRateLimiter(60 * 1000, 10, 'Too many website settings updates.'), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  let settings
  try { settings = validateSiteSettings(req.body) }
  catch (err) { return res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid settings' }) }
  try {
    await db.$transaction(async tx => {
      await tx.publicSiteSettings.upsert({ where: { id: 'public' }, create: { id: 'public', content: settings }, update: { content: settings } })
      await tx.auditLog.create({ data: { action: 'UPDATE_PUBLIC_SITE_SETTINGS', details: 'Administrator updated public privacy and support settings.' } })
    })
    res.json(settings)
  } catch (err) { sendInternalError(res, err, 'Unable to save website settings') }
})

adminRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Pragma', 'no-cache')
  next()
})

const adminAuthLimiter = createRateLimiter(15 * 60 * 1000, 30, 'Too many admin login attempts.')
const adminAccountLimiter = createRateLimiterWithKey(
  15 * 60 * 1000,
  10,
  'Too many admin login attempts.',
  (req) => `${getRequestIp(req) || 'unknown'}:platform-owner`
)
// Platform-wide cap shared with the mobile admin login (same scope), so a
// distributed password/TOTP search cannot sidestep the per-IP limits.
const adminLoginGlobalLimiter = createRateLimiterWithKey(
  15 * 60 * 1000,
  100,
  'Too many admin login attempts. Please wait before trying again.',
  () => 'global',
  'platform-owner-login'
)
const adminSensitiveActionLimiter = createRateLimiterWithKey(
  15 * 60 * 1000,
  5,
  'Too many sensitive admin actions. Please wait before trying again.',
  (req) => `admin-sensitive:${getRequestIp(req) || 'unknown'}`
)
const adminWebhookResendLimiter = createRateLimiterWithKey(
  15 * 60 * 1000,
  20,
  'Too many webhook resend attempts. Please wait before trying again.',
  (req) => `admin-webhook-resend:${getRequestIp(req) || 'unknown'}`
)

function adminAuditActor(req: Request): string {
  const session = getRequestAuthToken(req, OWNER_SESSION_COOKIE_NAME)
  // Store only a short HMAC-derived identifier, never the bearer/cookie token.
  const sessionFingerprint = session?.token ? hashToken(`audit-session:${session.token}`).slice(0, 16) : 'unknown-session'
  return `${process.env.ADMIN_EMAIL || 'platform-owner'} (session ${sessionFingerprint}) from ${getRequestIp(req) || 'unknown-ip'}`
}

function verifyAdminTotpCode(code: unknown): boolean {
  const secret = process.env.ADMIN_TOTP_SECRET
  const isLocalWithoutTotp = (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') && !secret
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return false
  if (isLocalWithoutTotp) return true
  return Boolean(secret) && verifyTotp(code, secret!)
}

/** Reveal-type actions always need a code entered right now, never a prior step-up. */
function requireFreshAdminTotp(req: Request, res: Response, next: NextFunction) {
  const code = req.body?.totp || req.get('x-admin-totp')
  if (!verifyAdminTotpCode(code)) {
    return res.status(401).json({ ok: false, error: 'A fresh 6-digit authenticator code is required for this action.' })
  }
  next()
}

/**
 * State-changing admin actions need either a code in this request or a recent
 * step-up on the session (POST /api/admin/step-up). A stolen 12-hour session
 * alone cannot approve, suspend, confirm payments or rotate credentials.
 */
async function requireAdminStepUp(req: Request, res: Response, next: NextFunction) {
  try {
    const code = req.body?.totp || req.get('x-admin-totp')
    if (code !== undefined && code !== null && code !== '') {
      if (!verifyAdminTotpCode(code)) {
        return res.status(401).json({ ok: false, error: 'Invalid authenticator code.' })
      }
      return next()
    }
    const session = getRequestAuthToken(req, OWNER_SESSION_COOKIE_NAME)
    if (await isSessionSteppedUp(session?.token, 'OWNER')) return next()
    return res.status(403).json({
      ok: false,
      code: 'STEP_UP_REQUIRED',
      method: 'totp',
      error: 'Enter a fresh 6-digit authenticator code to confirm this action.',
    })
  } catch (err) {
    next(err)
  }
}

function maskCredentialValue(val: string | null | undefined): string | null {
  if (!val) return null
  const clear = decryptCredential(val)
  if (!clear) return null
  if (clear.length <= 4) return '••••'
  return `••••••••${clear.slice(-4)}`
}

// Device rows carry a peppered credential hash and the last client IP; neither
// belongs in list responses.
const SAFE_DEVICE_SELECT = {
  id: true, deviceId: true, name: true, appVersion: true, androidVersion: true,
  lastSeenAt: true, revokedAt: true, createdAt: true,
} as const

function safeAdminClient(client: any) {
  if (!client) return client
  const {
    passwordHash: _passwordHash,
    apiKeyHash: _apiKeyHash,
    detectTokenHash: _detectTokenHash,
    webhookSecretHash: _webhookSecretHash,
    ...safe
  } = client
  return {
    ...safe,
    apiKey: maskCredentialValue(safe.apiKey),
    detectToken: maskCredentialValue(safe.detectToken),
    webhookSecret: maskCredentialValue(safe.webhookSecret),
  }
}

// ─── Admin Login ────────────────────────────────────────────────────

adminRouter.post('/auth', adminAuthLimiter, adminAccountLimiter, adminLoginGlobalLimiter, async (req: Request, res: Response) => {
  try {
    await handleAdminLogin(req, res)
  } catch (err: unknown) {
    // Express 4 does not catch async rejections; a database hiccup here must not crash the API.
    return sendInternalError(res, err)
  }
})

async function handleAdminLogin(req: Request, res: Response) {
  const { password, email, totp, tokenTransport } = req.body
  const expectedPassword = process.env.ADMIN_PASSWORD
  if (!expectedPassword || expectedPassword.length < 12) {
    return res.status(500).json({ ok: false, error: 'ADMIN_PASSWORD environment variable is not configured' })
  }

  const isLocalRuntime = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'
  const expectedEmail = process.env.ADMIN_EMAIL
  const totpSecret = process.env.ADMIN_TOTP_SECRET
  const emailIsValid = isLocalRuntime && !email
    ? true
    : typeof email === 'string' && Boolean(expectedEmail) && normalizeEmail(email) === normalizeEmail(expectedEmail!)
  const passwordIsValid =
    Boolean(password) &&
    typeof password === 'string' &&
    Buffer.byteLength(password, 'utf8') <= 128 &&
    timingSafeCompare(password, expectedPassword)

  // Verify password and email before consuming the single-use TOTP window so a
  // mistyped password does not burn the current authenticator code.
  const totpIsValid =
    passwordIsValid &&
    emailIsValid &&
    (isLocalRuntime && !totpSecret
      ? true
      : Boolean(totpSecret) && verifyTotp(totp, totpSecret!))

  if (!passwordIsValid || !emailIsValid || !totpIsValid) {
    return res.status(401).json({ ok: false, error: 'Invalid admin credentials' })
  }

  const token = await createOwnerSessionToken({
    userAgent: req.get('user-agent'),
    ipAddress: getRequestIp(req),
  })

  setOwnerSessionCookie(res, token)

  // Browser callers receive only the HttpOnly cookie. Native clients must opt
  // in explicitly so merely supplying MFA fields never exposes a bearer token
  // to browser JavaScript.
  const nativeBearerRequested = tokenTransport === 'bearer'
  return res.json({ ok: true, ...(nativeBearerRequested ? { token } : {}) })
}

// ─── Admin Step-up (re-authentication for sensitive actions) ────────

const adminStepUpLimiter = createRateLimiterWithKey(
  15 * 60 * 1000,
  10,
  'Too many authenticator attempts. Please wait before trying again.',
  (req) => `admin-step-up:${getRequestIp(req) || 'unknown'}`
)

adminRouter.post('/step-up', adminStepUpLimiter, requireAdmin, async (req: Request, res: Response) => {
  try {
    if (!verifyAdminTotpCode(req.body?.totp)) {
      return res.status(401).json({ ok: false, error: 'Invalid authenticator code.' })
    }
    const session = getRequestAuthToken(req, OWNER_SESSION_COOKIE_NAME)
    const expiresAt = await markSessionSteppedUp(session?.token, 'OWNER')
    if (!expiresAt) {
      return res.status(401).json({ ok: false, error: 'Sign in again to continue.' })
    }
    return res.json({ ok: true, stepUpExpiresAt: expiresAt.toISOString() })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Admin Logout ───────────────────────────────────────────────────

adminRouter.post('/logout', async (req: Request, res: Response) => {
  const credential = getRequestAuthToken(req, OWNER_SESSION_COOKIE_NAME)
  await revokeSessionToken(credential?.token, 'OWNER').catch(() => false)
  clearOwnerSessionCookie(res)
  return res.json({ ok: true, message: 'Admin logged out' })
})

// ─── Verify Admin Session ───────────────────────────────────────────

adminRouter.get('/session', requireAdmin, (_req: Request, res: Response) => {
  return res.json({ ok: true, authenticated: true })
})

// Detailed delivery signals are intentionally restricted to authenticated admins.
adminRouter.get('/health', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const health = await getWebhookDeliveryHealth()
    return res.status(health.healthy ? 200 : 503).json({ ok: true, webhooks: health })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Platform Overview Stats ────────────────────────────────────────

adminRouter.get('/stats', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const [
      totalClients,
      pendingClients,
      approvedClients,
      activeClients,
      suspendedClients,
      totalTransactions,
      confirmedTransactions,
      totalVolumeResult,
      totalDetectors,
      onlineDetectors,
      failedWebhooks,
      unmatchedPayments,
    ] = await Promise.all([
      db.client.count(),
      db.client.count({ where: { approvalStatus: 'PENDING' } }),
      db.client.count({ where: { approvalStatus: 'APPROVED' } }),
      db.client.count({ where: { approvalStatus: 'APPROVED', isActive: true } }),
      db.client.count({ where: { approvalStatus: 'APPROVED', isActive: false } }),
      db.transaction.count(),
      db.transaction.count({ where: { status: 'CONFIRMED' } }),
      db.transaction.aggregate({
        where: { status: 'CONFIRMED' },
        _sum: { amountEgp: true },
      }),
      db.detectorDevice.count(),
      db.detectorDevice.count({ where: { lastSeenAt: { gte: new Date(Date.now() - 5 * 60 * 1000) } } }),
      db.webhookLog.count({ where: { isSuccess: false } }),
      db.mismatchedPayment.count({ where: { status: 'UNMATCHED' } }),
    ])

    return res.json({
      ok: true,
      stats: {
        totalClients,
        pendingClients,
        approvedClients,
        activeClients,
        suspendedClients,
        totalTransactions,
        confirmedTransactions,
        totalVolumeEgp: totalVolumeResult._sum.amountEgp || 0,
        totalDetectors,
        onlineDetectors,
        failedWebhooks,
        unmatchedPayments,
      },
    })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Platform Transactions ──────────────────────────────────────────

adminRouter.get('/transactions', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { status, method, limit = '50' } = req.query
    const where: any = {}
    if (method === 'INSTAPAY' || method === 'VODAFONE_CASH') {
      where.paymentMethod = method
    }
    if (status && status !== 'all') {
      where.status = String(status).toUpperCase()
    }
    const transactions = await db.transaction.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: Math.min(100, Math.max(1, Number(limit))),
      include: {
        client: {
          select: { id: true, businessName: true, email: true },
        },
      },
    })
    return res.json({ ok: true, transactions })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── List Merchants ─────────────────────────────────────────────────

adminRouter.get('/clients', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const clients = await db.client.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        slug: true,
        businessName: true,
        businessType: true,
        firstName: true,
        lastName: true,
        whatsappNumber: true,
        email: true,
        instapayHandle: true,
        instapayPaymentUrl: true,
        vodafoneCashNumber: true,
        vodafoneCashPaymentUrl: true,
        approvalStatus: true,
        isActive: true,
        apiKey: true,
        detectToken: true,
        webhookUrl: true,
        webhookSecret: true,
        subscriptionPlan: true,
        subscriptionEndsAt: true,
        isFreeTrial: true,
        txLimit: true,
        txCount: true,
        createdAt: true,
        updatedAt: true,
        detectorDevices: { orderBy: { lastSeenAt: 'desc' }, take: 1, select: SAFE_DEVICE_SELECT },
        _count: {
          select: { transactions: true },
        },
      },
    })
    return res.json({ ok: true, clients: clients.map(safeAdminClient) })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to retrieve merchants')
  }
})

// ─── Approve Merchant ───────────────────────────────────────────────

// Monitoring and operational controls for an individual merchant.
adminRouter.get('/clients/:id/overview', requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const client = await db.client.findUnique({
      where: { id },
      select: {
        id: true,
        businessName: true,
        approvalStatus: true,
        isActive: true,
        apiKeyLastUsedAt: true,
        detectTokenLastUsedAt: true,
        subscriptionEndsAt: true,
        checkoutTtlMin: true,
        detectorDevices: { orderBy: { lastSeenAt: 'desc' }, select: SAFE_DEVICE_SELECT },
      },
    })
    if (!client) return res.status(404).json({ ok: false, error: 'Merchant not found.' })

    const [transactionGroups, confirmedVolume, unmatchedPayments, webhookTotal, webhookSuccess, latestWebhook, activeSessions, latestTransaction] = await Promise.all([
      db.transaction.groupBy({ by: ['status'], where: { clientId: id }, _count: { _all: true } }),
      db.transaction.aggregate({ where: { clientId: id, status: 'CONFIRMED' }, _sum: { amountEgp: true } }),
      db.mismatchedPayment.count({ where: { clientId: id, status: 'UNMATCHED' } }),
      db.webhookLog.count({ where: { clientId: id } }),
      db.webhookLog.count({ where: { clientId: id, isSuccess: true } }),
      db.webhookLog.findFirst({
        where: { clientId: id },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true, isSuccess: true, statusCode: true, event: true },
      }),
      db.authSession.count({ where: { clientId: id, kind: 'MERCHANT', revokedAt: null, expiresAt: { gt: new Date() } } }),
      db.transaction.findFirst({
        where: { clientId: id },
        orderBy: { createdAt: 'desc' },
        select: { sessionId: true, status: true, amountEgp: true, createdAt: true },
      }),
    ])

    const transactionsByStatus = Object.fromEntries(transactionGroups.map((group) => [group.status, group._count._all]))
    const totalTransactions = transactionGroups.reduce((total, group) => total + group._count._all, 0)
    const detectorOnlineCount = client.detectorDevices.filter(
      (device) => Date.now() - device.lastSeenAt.getTime() <= 5 * 60 * 1000
    ).length

    return res.json({
      ok: true,
      overview: {
        ...client,
        activeSessions,
        detectorOnlineCount,
        totalTransactions,
        transactionsByStatus,
        confirmedVolumeEgp: confirmedVolume._sum.amountEgp || 0,
        unmatchedPayments,
        webhookTotal,
        webhookSuccess,
        webhookSuccessRate: webhookTotal > 0 ? Math.round((webhookSuccess / webhookTotal) * 100) : null,
        latestWebhook,
        latestTransaction,
      },
    })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

adminRouter.patch('/clients/:id/access', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    if (typeof req.body?.isActive !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'isActive must be a boolean.' })
    }
    const existing = await db.client.findUnique({ where: { id } })
    if (!existing) return res.status(404).json({ ok: false, error: 'Merchant not found.' })
    if (req.body.isActive && existing.approvalStatus !== 'APPROVED') {
      return res.status(409).json({ ok: false, error: 'Only approved merchants can be activated.' })
    }

    const client = await db.client.update({
      where: { id },
      data: { isActive: req.body.isActive, suspendedAt: req.body.isActive ? null : new Date() },
    })
    const revokedSessions = req.body.isActive ? 0 : await revokeAllMerchantSessions(id)
    await db.auditLog.create({
      data: {
        action: req.body.isActive ? 'ACTIVATE_MERCHANT' : 'SUSPEND_MERCHANT',
        details: `${req.body.isActive ? 'Activated' : 'Suspended'} merchant ${client.businessName}${revokedSessions ? ` and revoked ${revokedSessions} session(s)` : ''}`,
      },
    })
    return res.json({ ok: true, client: safeAdminClient(client), revokedSessions })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

adminRouter.post('/clients/:id/revoke-sessions', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const client = await db.client.findUnique({ where: { id }, select: { businessName: true } })
    if (!client) return res.status(404).json({ ok: false, error: 'Merchant not found.' })
    const revokedSessions = await revokeAllMerchantSessions(id)
    await db.auditLog.create({
      data: { action: 'REVOKE_MERCHANT_SESSIONS', details: `Revoked ${revokedSessions} active session(s) for ${client.businessName}` },
    })
    return res.json({ ok: true, revokedSessions })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

adminRouter.post('/clients/:id/rotate-keys', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const existing = await db.client.findUnique({ where: { id } })
    if (!existing) return res.status(404).json({ ok: false, error: 'Merchant not found.' })
    if (existing.approvalStatus !== 'APPROVED') {
      return res.status(409).json({ ok: false, error: 'Integration keys can only be rotated for approved merchants.' })
    }
    const keys = generateMerchantKeys()
    const client = await db.client.update({
      where: { id },
      data: {
        apiKey: encryptCredential(keys.apiKey),
        detectToken: encryptCredential(keys.detectToken),
        webhookSecret: encryptCredential(keys.webhookSecret),
        apiKeyHash: keys.apiKeyHash,
        detectTokenHash: keys.detectTokenHash,
        webhookSecretHash: keys.webhookSecretHash,
        apiKeyLastUsedAt: null,
        detectTokenLastUsedAt: null,
      },
    })
    await db.auditLog.create({
      data: { action: 'ROTATE_MERCHANT_KEYS', details: `Rotated API, detector, and webhook credentials for ${client.businessName}` },
    })
    return res.json({ ok: true, client: safeAdminClient(client) })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to rotate merchant credentials')
  }
})

// Dedicated audit-logged action to reveal plaintext merchant credentials.
adminRouter.post('/clients/:id/reveal-credentials', adminSensitiveActionLimiter, requireAdmin, requireFreshAdminTotp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const client = await db.client.findUnique({
      where: { id },
      select: {
        id: true,
        businessName: true,
        apiKey: true,
        detectToken: true,
        webhookSecret: true,
      },
    })
    if (!client) return res.status(404).json({ ok: false, error: 'Merchant not found.' })

    await db.auditLog.create({
      data: {
        action: 'REVEAL_MERCHANT_CREDENTIALS',
        details: `Superadmin ${adminAuditActor(req)} revealed plaintext integration credentials for merchant ${client.businessName} (${client.id})`,
      },
    })

    return res.json({
      ok: true,
      credentials: {
        apiKey: decryptCredential(client.apiKey),
        detectToken: decryptCredential(client.detectToken),
        webhookSecret: decryptCredential(client.webhookSecret),
      },
    })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to reveal merchant credentials')
  }
})

// Approve a new or previously rejected merchant.
adminRouter.post('/clients/:id/approve', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const existing = await db.client.findUnique({ where: { id } })
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Merchant not found' })
    }

    const keys = generateMerchantKeys()
    const rawApiKey = decryptCredential(existing.apiKey) || keys.apiKey
    const rawDetectToken = decryptCredential(existing.detectToken) || keys.detectToken
    const rawWebhookSecret = decryptCredential(existing.webhookSecret) || keys.webhookSecret

    const client = await db.client.update({
      where: { id },
      data: {
        approvalStatus: 'APPROVED',
        isActive: true,
        suspendedAt: null,
        apiKey: encryptCredential(rawApiKey),
        detectToken: encryptCredential(rawDetectToken),
        webhookSecret: encryptCredential(rawWebhookSecret),
        apiKeyHash: existing.apiKeyHash || keys.apiKeyHash,
        detectTokenHash: existing.detectTokenHash || keys.detectTokenHash,
        webhookSecretHash: existing.webhookSecretHash || keys.webhookSecretHash,
      },
    })
    await revokeAllMerchantSessions(client.id)

    // Create an in-app welcome notification in the merchant's inbox
    await db.merchantNotification.create({
      data: {
        clientId: client.id,
        title: '🎉 Account Approved & Integration Ready!',
        message: `Welcome to InstaPay Payment Gateway! Your account for "${client.businessName}" has been approved. Your live API Key, Companion Detector Token, and Webhook Secret are activated. Head to the Developer Portal to retrieve your keys and start accepting payments.`,
        severity: 'INFO',
      },
    }).catch((err) => console.warn('[admin/approve] notification error:', err))

    // Send email notification to merchant
    sendMerchantApprovalEmail({
      to: client.email,
      businessName: client.businessName,
      apiKeyPrefix: rawApiKey.slice(0, 14) + '...',
    }).catch((err) => console.warn('[admin/approve] email error:', err))

    await db.auditLog.create({
      data: {
        action: 'APPROVE_MERCHANT',
        details: `Approved merchant ${client.businessName} (${client.email}) and generated integration tokens (API key: ${rawApiKey.slice(0, 12)}..., detect token, webhook secret)`,
      },
    })

    return res.json({ ok: true, client: safeAdminClient(client) })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to approve merchant')
  }
})

// ─── Reject Merchant ────────────────────────────────────────────────

adminRouter.post('/clients/:id/reject', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const client = await db.client.update({
      where: { id },
      data: {
        approvalStatus: 'REJECTED',
        isActive: false,
      },
    })
    await revokeAllMerchantSessions(client.id)

    await db.auditLog.create({
      data: {
        action: 'REJECT_MERCHANT',
        details: `Rejected merchant ${client.businessName}`,
      },
    })

    return res.json({ ok: true, client: safeAdminClient(client) })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to reject merchant')
  }
})

// ─── Force Confirm Transaction ──────────────────────────────────────

adminRouter.post('/transactions/:sessionId/confirm', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const sessionId = String(req.params.sessionId)
    const settlement = await confirmTransactionAsOwner(sessionId)
    if (!settlement) {
      return res.status(404).json({ ok: false, error: 'Transaction not found' })
    }
    const updated = settlement.transaction
    if (settlement.newlyConfirmed) void kickWebhookWorker()

    // Emit live update to Customer Checkout Waiting Screen
    emitCheckoutUpdate({
      sessionId: updated.sessionId,
      status: 'CONFIRMED',
      amountEgp: updated.amountEgp,
      detectedAmountEgp: updated.detectedAmountEgp,
      senderHandle: updated.senderHandle,
      detectedRef: updated.detectedRef,
      detectedAt: updated.detectedAt?.toISOString() ?? null,
    })

    // Confirmation webhook is queued transactionally with the settlement.

    await db.auditLog.create({
      data: {
        action: 'FORCE_CONFIRM',
        details: settlement.newlyConfirmed
          ? `Admin force-confirmed transaction ${sessionId} for ${updated.amountEgp} EGP`
          : `Admin confirmation was idempotent for already-confirmed transaction ${sessionId}`,
      },
    })

    const { client: _client, ...safeTransaction } = updated
    return res.json({ ok: true, transaction: safeTransaction })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Audit Log ──────────────────────────────────────────────────────

adminRouter.get('/audit', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const logs = await db.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    return res.json({ ok: true, logs: logs.map(presentNotificationAudit) })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Webhook Logs & Retries ─────────────────────────────────────────

adminRouter.get('/webhooks', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const logs = await db.webhookLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        client: {
          select: { businessName: true, email: true },
        },
      },
    })
    return res.json({ ok: true, logs })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// Manual resend action for failed or exhausted webhook deliveries.
adminRouter.post('/webhooks/:id/resend', adminWebhookResendLimiter, requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const log = await db.webhookLog.findUnique({
      where: { id },
      include: {
        client: {
          select: { id: true, businessName: true, webhookUrl: true, webhookSecret: true },
        },
      },
    })

    if (!log) {
      return res.status(404).json({ ok: false, error: 'Webhook log not found' })
    }

    if (!log.client) {
      return res.status(400).json({ ok: false, error: 'Associated merchant no longer exists' })
    }

    if (log.isSuccess) {
      return res.status(409).json({ ok: false, error: 'Successful webhook deliveries cannot be resent.' })
    }

    let payload: any
    try {
      payload = JSON.parse(log.payload)
    } catch {
      return res.status(400).json({ ok: false, error: 'Invalid stored webhook payload JSON' })
    }

    // Claim the delivery before sending. This prevents a second manual resend
    // or the retry worker from dispatching the same event concurrently.
    const now = new Date()
    const claim = await db.webhookLog.updateMany({
      where: {
        id: log.id,
        isSuccess: false,
        outcomeKnown: true,
        OR: [
          { deliveryLockedUntil: null },
          { deliveryLockedUntil: { lte: now } },
        ],
      },
      data: { deliveryLockedUntil: new Date(now.getTime() + 60_000), deliveryStartedAt: now, outcomeKnown: false },
    })
    if (claim.count !== 1) {
      return res.status(409).json({ ok: false, error: 'This webhook delivery is already being processed.' })
    }

    const targetUrl = log.client.webhookUrl || log.url
    const result = await forwardToClientWebhook(
      log.client.id,
      targetUrl,
      log.client.webhookSecret,
      payload,
      log.attempt + 1,
      log.id,
      log.eventId || undefined
    )

    await db.auditLog.create({
      data: {
        action: 'RESEND_WEBHOOK',
        details: `Manual admin resend by ${adminAuditActor(req)} for webhook log ${log.id} (${log.event}) to ${targetUrl}: ${
          result.persistenceFailed
            ? 'PERSISTENCE_FAILED — automatic retries paused for manual review'
            : result.success ? 'SUCCESS' : `FAILED (${result.error || result.statusCode})`
        }`,
      },
    })

    return res.status(result.persistenceFailed ? 202 : 200).json({
      ok: !result.persistenceFailed,
      result,
      message: result.persistenceFailed
        ? 'Delivery was attempted, but its result could not be recorded. Automatic retries are paused for manual review.'
        : result.success ? 'Webhook redelivered successfully' : `Delivery attempted: ${result.error}`,
    })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to resend webhook')
  }
})

// Release an unknown-outcome delivery after an administrator has verified the
// merchant-side result. It remains unscheduled and can be manually resent.
adminRouter.post('/webhooks/:id/release-review', adminSensitiveActionLimiter, requireAdmin, requireFreshAdminTotp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const updated = await db.webhookLog.updateMany({
      where: { id, isSuccess: false, outcomeKnown: false },
      data: { outcomeKnown: true, deliveryLockedUntil: null, nextAttemptAt: null },
    })
    if (updated.count !== 1) return res.status(404).json({ ok: false, error: 'No webhook delivery awaiting manual review was found.' })
    await db.auditLog.create({ data: { action: 'RELEASE_WEBHOOK_REVIEW', details: `Admin ${adminAuditActor(req)} released webhook log ${id} after manual outcome review.` } })
    return res.json({ ok: true, message: 'Webhook review hold released. Use resend only after confirming the merchant outcome.' })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to release webhook review hold')
  }
})

// ─── Subscription Plans Management ──────────────────────────────────

adminRouter.get('/plans', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const plans = await db.plan.findMany({
      orderBy: { priceEgp: 'asc' },
    })
    const now = Date.now()
    return res.json({
      ok: true,
      plans: plans.map((plan) => ({
        ...plan,
        hasActiveOffer: plan.offerPriceEgp !== null && plan.offerPriceEgp < plan.priceEgp && Boolean(plan.offerEndsAt && plan.offerEndsAt.getTime() > now),
      })),
    })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

adminRouter.patch('/plans', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const { name, priceEgp, maxTransactions, periodDays, description, isActive, offerPriceEgp, offerLabel, offerValidDays, clearOffer } = req.body
    if (!name) {
      return res.status(400).json({ ok: false, error: 'Plan name is required.' })
    }

    const currentPlan = await db.plan.findUnique({ where: { name: String(name).toUpperCase() } })
    if (!currentPlan) return res.status(404).json({ ok: false, error: 'Plan not found.' })

    const data: Record<string, any> = {}
    if (priceEgp !== undefined) {
      const parsedPrice = Number(priceEgp)
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || parsedPrice > 10_000_000) return res.status(400).json({ ok: false, error: 'Plan price must be between 0 and 10,000,000 EGP.' })
      data.priceEgp = parsedPrice
    }
    if (maxTransactions !== undefined) {
      const parsedLimit = Number(maxTransactions)
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100_000_000) return res.status(400).json({ ok: false, error: 'Transaction limit must be between 1 and 100,000,000.' })
      data.maxTransactions = parsedLimit
    }
    if (periodDays !== undefined) {
      const parsedPeriod = Number(periodDays)
      if (!Number.isInteger(parsedPeriod) || parsedPeriod < 1 || parsedPeriod > 3650) return res.status(400).json({ ok: false, error: 'Plan duration must be between 1 and 3,650 days.' })
      data.periodDays = parsedPeriod
    }
    if (description !== undefined) data.description = String(description)
    if (isActive !== undefined) data.isActive = Boolean(isActive)

    if (clearOffer === true || offerPriceEgp === null || offerPriceEgp === '') {
      data.offerPriceEgp = null
      data.offerLabel = null
      data.offerEndsAt = null
    } else if (offerPriceEgp !== undefined) {
      const parsedOfferPrice = Number(offerPriceEgp)
      const basePrice = data.priceEgp ?? currentPlan.priceEgp
      const parsedValidDays = Number(offerValidDays)
      if (basePrice <= 0) return res.status(400).json({ ok: false, error: 'Offers can only be added to paid plans.' })
      if (!Number.isFinite(parsedOfferPrice) || parsedOfferPrice <= 0 || parsedOfferPrice >= basePrice) return res.status(400).json({ ok: false, error: 'Offer price must be greater than 0 EGP and lower than the regular plan price.' })
      if (!Number.isInteger(parsedValidDays) || parsedValidDays < 1 || parsedValidDays > 365) return res.status(400).json({ ok: false, error: 'Offer validity must be between 1 and 365 days.' })
      const cleanLabel = String(offerLabel || 'Limited-time offer').trim()
      if (!cleanLabel || cleanLabel.length > 80) return res.status(400).json({ ok: false, error: 'Offer label must be between 1 and 80 characters.' })
      data.offerPriceEgp = parsedOfferPrice
      data.offerLabel = cleanLabel
      data.offerEndsAt = new Date(Date.now() + parsedValidDays * 24 * 60 * 60 * 1000)
    } else if (data.priceEgp !== undefined && currentPlan.offerPriceEgp !== null && currentPlan.offerPriceEgp >= data.priceEgp) {
      data.offerPriceEgp = null
      data.offerLabel = null
      data.offerEndsAt = null
    }

    const updated = await db.plan.update({
      where: { name: String(name).toUpperCase() },
      data,
    })

    if (updated.name === 'FREE_TRIAL') {
      if (data.maxTransactions !== undefined) {
        await db.client.updateMany({
          where: {
            OR: [{ subscriptionPlan: 'FREE_TRIAL' }, { isFreeTrial: true }],
          },
          data: { txLimit: data.maxTransactions },
        })
      }
      // Trial duration changes apply to future activations; never revive or restart an existing trial.

    }

    const updatedPlan = updated as any
    await db.auditLog.create({
      data: {
        action: 'UPDATE_PLAN',
        details: `Updated plan ${updatedPlan.name}: ${updatedPlan.priceEgp} EGP, max ${updatedPlan.maxTransactions} txs, period ${updatedPlan.periodDays ?? 30} days, active: ${updatedPlan.isActive ?? true}${updatedPlan.offerPriceEgp !== null && updatedPlan.offerEndsAt ? `, offer ${updatedPlan.offerPriceEgp} EGP until ${updatedPlan.offerEndsAt.toISOString()}` : ', no active offer'}`,
      },
    })

    return res.json({ ok: true, plan: updated })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Trial Plan Administration (Period & Transaction Times) ──────────

adminRouter.get('/trial', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const trialPlan = await db.plan.findUnique({
      where: { name: 'FREE_TRIAL' },
    })
    return res.json({ ok: true, trialPlan })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

adminRouter.patch('/trial', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const { periodDays, maxTransactions, isActive, description } = req.body
    const data: Record<string, any> = {}
    if (periodDays !== undefined) {
      const parsedPeriod = Number(periodDays)
      if (!Number.isInteger(parsedPeriod) || parsedPeriod < 1 || parsedPeriod > 3650) {
        return res.status(400).json({ ok: false, error: 'Trial duration must be an integer between 1 and 3,650 days.' })
      }
      data.periodDays = parsedPeriod
    }
    if (maxTransactions !== undefined) {
      const parsedLimit = Number(maxTransactions)
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100_000_000) {
        return res.status(400).json({ ok: false, error: 'Trial transaction limit must be an integer between 1 and 100,000,000.' })
      }
      data.maxTransactions = parsedLimit
    }
    if (isActive !== undefined) data.isActive = Boolean(isActive)
    if (description !== undefined) data.description = String(description).slice(0, 500)

    const updated = await (db.plan as any).upsert({
      where: { name: 'FREE_TRIAL' },
      update: data,
      create: {
        name: 'FREE_TRIAL',
        priceEgp: 0,
        maxTransactions: data.maxTransactions ?? 50,
        periodDays: data.periodDays ?? 14,
        description: data.description ?? '14-Day introductory free trial with live InstaPay detection and 50 transactions',
        isActive: data.isActive ?? true,
      },
    })

    // ─── Live Synchronize All Merchants on FREE_TRIAL ─────────────────
    if (data.maxTransactions !== undefined) {
      await db.client.updateMany({
        where: {
          OR: [{ subscriptionPlan: 'FREE_TRIAL' }, { isFreeTrial: true }],
        },
        data: { txLimit: data.maxTransactions },
      })
    }

    // Existing trial deadlines remain fixed. The new duration is used on first activation only.

    const updatedTrial = updated as any
    await db.auditLog.create({
      data: {
        action: 'UPDATE_TRIAL_PLAN',
        details: `Configured Trial Plan: period ${updatedTrial.periodDays ?? 14} days, max ${updatedTrial.maxTransactions ?? 50} txs, active: ${updatedTrial.isActive ?? true}`,
      },
    })

    return res.json({
      ok: true,
      message: `Trial plan configured: ${updatedTrial.periodDays ?? 14} days period, ${updatedTrial.maxTransactions ?? 50} transactions limit`,
      trialPlan: updated,
    })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Manual Merchant Plan Assignment ────────────────────────────────

adminRouter.post('/clients/:id/plan', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const { planName, customTxLimit, extendDays } = req.body

    if (!planName || typeof planName !== 'string') {
      return res.status(400).json({ ok: false, error: 'Plan name is required.' })
    }
    const parsedTxLimit = customTxLimit !== undefined ? Number(customTxLimit) : undefined
    const parsedExtendDays = extendDays !== undefined ? Number(extendDays) : undefined
    if (parsedTxLimit !== undefined && (!Number.isInteger(parsedTxLimit) || parsedTxLimit < 1 || parsedTxLimit > 10_000_000)) {
      return res.status(400).json({ ok: false, error: 'Transaction limit must be an integer between 1 and 10,000,000.' })
    }
    if (parsedExtendDays !== undefined && (!Number.isInteger(parsedExtendDays) || parsedExtendDays < 1 || parsedExtendDays > 3650)) {
      return res.status(400).json({ ok: false, error: 'Extension must be an integer between 1 and 3,650 days.' })
    }

    const plan = await db.plan.findUnique({ where: { name: String(planName).toUpperCase() } })
    if (!plan && planName) {
      return res.status(404).json({ ok: false, error: 'Specified plan does not exist.' })
    }

    const effectiveExtendDays = parsedExtendDays ?? (plan?.periodDays ?? 30)
    const txLimit = parsedTxLimit ?? plan?.maxTransactions ?? 1000
    const subscriptionEndsAt = new Date(Date.now() + effectiveExtendDays * 24 * 60 * 60 * 1000)

    if (plan?.name === 'FREE_TRIAL') {
      const claimed = await db.client.updateMany({
        where: { id, trialRedeemedAt: null, subscriptionEndsAt: null, subscriptionPlan: 'FREE_TRIAL', isFreeTrial: true },
        data: { trialRedeemedAt: new Date(), subscriptionEndsAt, txLimit, txCount: 0 },
      })
      if (claimed.count !== 1) {
        return res.status(409).json({ ok: false, error: 'Free trial has already been used or this merchant is not eligible.' })
      }
      const trialClient = await db.client.findUniqueOrThrow({ where: { id } })
      await db.auditLog.create({ data: { action: 'ACTIVATE_TRIAL', details: `Admin activated the one-time free trial for merchant ${id}` } }).catch(() => {})
      return res.json({ ok: true, client: safeAdminClient(trialClient) })
    }

    const updated = await db.client.update({
      where: { id },
      data: {
        subscriptionPlan: plan?.name || String(planName).toUpperCase(),
        txLimit,
        isFreeTrial: (plan?.name || String(planName).toUpperCase()) === 'FREE_TRIAL',
        subscriptionEndsAt,
      },
    })

    await db.auditLog.create({
      data: {
        action: 'OVERRIDE_MERCHANT_PLAN',
        details: `Superadmin set plan for ${updated.businessName} to ${updated.subscriptionPlan} (Limit: ${txLimit} txs)`,
      },
    })

    return res.json({ ok: true, client: safeAdminClient(updated) })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

// ─── Broadcast / Targeted Merchant Notification ─────────────────────

adminRouter.get('/special-offers', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const offers = await db.specialOffer.findMany({
      include: { client: { select: { id: true, businessName: true, email: true, subscriptionPlan: true } } },
      orderBy: { createdAt: 'desc' },
    })
    return res.json({ ok: true, offers })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

adminRouter.post('/special-offers', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const clientId = String(req.body?.clientId || '')
    const title = String(req.body?.title || '').trim()
    const description = String(req.body?.description || '').trim()
    const priceEgp = Number(req.body?.priceEgp)
    const maxTransactions = Number(req.body?.maxTransactions)
    const periodDays = Number(req.body?.periodDays)
    const validDays = Number(req.body?.validDays)
    if (!clientId || !title || title.length > 120) return res.status(400).json({ ok: false, error: 'Merchant and an offer title of up to 120 characters are required.' })
    if (!Number.isFinite(priceEgp) || priceEgp <= 0 || priceEgp > 10_000_000) return res.status(400).json({ ok: false, error: 'Offer price must be between 0 and 10,000,000 EGP.' })
    if (!Number.isInteger(maxTransactions) || maxTransactions < 1 || maxTransactions > 100_000_000) return res.status(400).json({ ok: false, error: 'Transaction allowance must be between 1 and 100,000,000.' })
    if (!Number.isInteger(periodDays) || periodDays < 1 || periodDays > 3650) return res.status(400).json({ ok: false, error: 'Subscription duration must be between 1 and 3,650 days.' })
    if (!Number.isInteger(validDays) || validDays < 1 || validDays > 365) return res.status(400).json({ ok: false, error: 'Offer validity must be between 1 and 365 days.' })
    const client = await db.client.findUnique({ where: { id: clientId }, select: { businessName: true, approvalStatus: true } })
    if (!client) return res.status(404).json({ ok: false, error: 'Merchant not found.' })
    if (client.approvalStatus !== 'APPROVED') return res.status(409).json({ ok: false, error: 'Special offers can only be assigned to approved merchants.' })

    const offer = await db.specialOffer.create({
      data: { clientId, title, description: description || null, priceEgp, maxTransactions, periodDays, validUntil: new Date(Date.now() + validDays * 24 * 60 * 60 * 1000) },
      include: { client: { select: { id: true, businessName: true, email: true, subscriptionPlan: true } } },
    })
    await db.merchantNotification.create({
      data: { clientId, title: `Exclusive offer: ${title}`, message: `A custom ${periodDays}-day package with ${maxTransactions.toLocaleString()} transactions is available for ${priceEgp.toFixed(2)} EGP. Open Plans & Billing to review it.`, severity: 'INFO' },
    })
    await db.auditLog.create({ data: { action: 'CREATE_SPECIAL_OFFER', details: `Created "${title}" for ${client.businessName}: ${priceEgp} EGP, ${maxTransactions} txs, ${periodDays} days` } })
    return res.status(201).json({ ok: true, offer })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

adminRouter.patch('/special-offers/:id', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const existing = await db.specialOffer.findUnique({ where: { id }, include: { client: { select: { businessName: true } } } })
    if (!existing) return res.status(404).json({ ok: false, error: 'Special offer not found.' })
    if (existing.status === 'ACCEPTED') return res.status(409).json({ ok: false, error: 'Accepted offers are immutable.' })
    const data: Record<string, string | number | Date | null> = {}
    if (req.body.status !== undefined) {
      const status = String(req.body.status).toUpperCase()
      if (!['ACTIVE', 'REVOKED'].includes(status)) return res.status(400).json({ ok: false, error: 'Offer status must be ACTIVE or REVOKED.' })
      data.status = status
    }
    if (req.body.title !== undefined) {
      const title = String(req.body.title).trim()
      if (!title || title.length > 120) return res.status(400).json({ ok: false, error: 'Offer title must be 1-120 characters.' })
      data.title = title
    }
    if (req.body.description !== undefined) data.description = String(req.body.description).trim().slice(0, 1000) || null
    for (const field of ['priceEgp', 'maxTransactions', 'periodDays'] as const) {
      if (req.body[field] !== undefined) data[field] = Number(req.body[field])
    }
    if (data.priceEgp !== undefined && (!Number.isFinite(data.priceEgp) || Number(data.priceEgp) <= 0 || Number(data.priceEgp) > 10_000_000)) return res.status(400).json({ ok: false, error: 'Invalid offer price.' })
    if (data.maxTransactions !== undefined && (!Number.isInteger(data.maxTransactions) || Number(data.maxTransactions) < 1 || Number(data.maxTransactions) > 100_000_000)) return res.status(400).json({ ok: false, error: 'Invalid transaction allowance.' })
    if (data.periodDays !== undefined && (!Number.isInteger(data.periodDays) || Number(data.periodDays) < 1 || Number(data.periodDays) > 3650)) return res.status(400).json({ ok: false, error: 'Invalid subscription duration.' })
    if (req.body.validDays !== undefined) {
      const validDays = Number(req.body.validDays)
      if (!Number.isInteger(validDays) || validDays < 1 || validDays > 365) return res.status(400).json({ ok: false, error: 'Offer validity must be between 1 and 365 days.' })
      data.validUntil = new Date(Date.now() + validDays * 24 * 60 * 60 * 1000)
    }
    const offer = await db.specialOffer.update({ where: { id }, data, include: { client: { select: { id: true, businessName: true, email: true, subscriptionPlan: true } } } })
    await db.auditLog.create({ data: { action: 'UPDATE_SPECIAL_OFFER', details: `Updated special offer "${offer.title}" for ${existing.client.businessName}; status: ${offer.status}` } })
    return res.json({ ok: true, offer })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

adminRouter.get('/bundles', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const [bundles, purchaseGroups] = await Promise.all([
      db.topUpBundle.findMany({ orderBy: [{ sortOrder: 'asc' }, { priceEgp: 'asc' }] }),
      db.bundlePurchase.groupBy({
        by: ['bundleId', 'status'],
        _count: { _all: true },
        _sum: { priceEgp: true, extraTx: true },
      }),
    ])
    const catalog = bundles.map((bundle) => {
      const groups = purchaseGroups.filter((group) => group.bundleId === bundle.id)
      const confirmed = groups.find((group) => group.status === 'CONFIRMED')
      return {
        ...bundle,
        purchaseCount: groups.reduce((total, group) => total + group._count._all, 0),
        confirmedPurchaseCount: confirmed?._count._all || 0,
        confirmedRevenueEgp: confirmed?._sum.priceEgp || 0,
        grantedTransactions: confirmed?._sum.extraTx || 0,
      }
    })
    return res.json({ ok: true, bundles: catalog })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

adminRouter.post('/bundles', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const name = String(req.body?.name || '').trim().toUpperCase()
    const displayName = String(req.body?.displayName || '').trim()
    const description = String(req.body?.description || '').trim()
    const priceEgp = Number(req.body?.priceEgp)
    const extraTx = Number(req.body?.extraTx)
    const sortOrder = req.body?.sortOrder === undefined ? 0 : Number(req.body.sortOrder)
    if (!/^[A-Z0-9_]{3,50}$/.test(name)) return res.status(400).json({ ok: false, error: 'Bundle key must be 3-50 uppercase letters, numbers, or underscores.' })
    if (!displayName || displayName.length > 80) return res.status(400).json({ ok: false, error: 'Display name is required and must not exceed 80 characters.' })
    if (!Number.isFinite(priceEgp) || priceEgp <= 0 || priceEgp > 1_000_000) return res.status(400).json({ ok: false, error: 'Price must be between 0 and 1,000,000 EGP.' })
    if (!Number.isInteger(extraTx) || extraTx < 1 || extraTx > 10_000_000) return res.status(400).json({ ok: false, error: 'Extra transactions must be an integer between 1 and 10,000,000.' })
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10_000) return res.status(400).json({ ok: false, error: 'Sort order must be an integer between 0 and 10,000.' })

    const bundle = await db.topUpBundle.create({
      data: { name, displayName, description: description || null, priceEgp, extraTx, sortOrder, isActive: req.body?.isActive !== false },
    })
    await db.auditLog.create({ data: { action: 'CREATE_TOPUP_BUNDLE', details: `Created ${bundle.displayName}: ${bundle.priceEgp} EGP for ${bundle.extraTx} extra transactions` } })
    return res.status(201).json({ ok: true, bundle })
  } catch (err: unknown) {
    const error = err as Error & { code?: string }
    if (error.code === 'P2002') return res.status(409).json({ ok: false, error: 'A bundle with this key already exists.' })
    return sendInternalError(res, err, 'Failed to create top-up bundle')
  }
})

adminRouter.patch('/bundles/:id', requireAdmin, requireAdminStepUp, async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id)
    const existing = await db.topUpBundle.findUnique({ where: { id } })
    if (!existing) return res.status(404).json({ ok: false, error: 'Bundle not found.' })
    const data: Record<string, string | number | boolean | null> = {}
    if (req.body.displayName !== undefined) {
      const displayName = String(req.body.displayName).trim()
      if (!displayName || displayName.length > 80) return res.status(400).json({ ok: false, error: 'Display name must be 1-80 characters.' })
      data.displayName = displayName
    }
    if (req.body.description !== undefined) data.description = String(req.body.description).trim().slice(0, 500) || null
    if (req.body.priceEgp !== undefined) {
      const priceEgp = Number(req.body.priceEgp)
      if (!Number.isFinite(priceEgp) || priceEgp <= 0 || priceEgp > 1_000_000) return res.status(400).json({ ok: false, error: 'Price must be between 0 and 1,000,000 EGP.' })
      data.priceEgp = priceEgp
    }
    if (req.body.extraTx !== undefined) {
      const extraTx = Number(req.body.extraTx)
      if (!Number.isInteger(extraTx) || extraTx < 1 || extraTx > 10_000_000) return res.status(400).json({ ok: false, error: 'Extra transactions must be an integer between 1 and 10,000,000.' })
      data.extraTx = extraTx
    }
    if (req.body.sortOrder !== undefined) {
      const sortOrder = Number(req.body.sortOrder)
      if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10_000) return res.status(400).json({ ok: false, error: 'Sort order must be an integer between 0 and 10,000.' })
      data.sortOrder = sortOrder
    }
    if (req.body.isActive !== undefined) {
      if (typeof req.body.isActive !== 'boolean') return res.status(400).json({ ok: false, error: 'isActive must be a boolean.' })
      data.isActive = req.body.isActive
    }
    if (Object.keys(data).length === 0) return res.status(400).json({ ok: false, error: 'No bundle changes were provided.' })

    const bundle = await db.topUpBundle.update({ where: { id }, data })
    await db.auditLog.create({ data: { action: 'UPDATE_TOPUP_BUNDLE', details: `Updated ${bundle.displayName}: ${bundle.priceEgp} EGP, ${bundle.extraTx} extra transactions, active: ${bundle.isActive}` } })
    return res.json({ ok: true, bundle })
  } catch (err: unknown) {
    return sendInternalError(res, err)
  }
})

adminRouter.get('/notifications', requireAdmin, async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store')
  try {
    const logs = await db.auditLog.findMany({where:{action:'BROADCAST_NOTIFICATION'}, orderBy:{createdAt:'desc'}, take:25})
    return res.json({ok:true, capabilities:{idempotentSending:true, strictAudience:true, maxTitle:150, maxMessage:2000}, broadcasts:logs.map(presentNotificationAudit)})
  } catch (err) { return sendInternalError(res, err, 'Could not load notification history') }
})

adminRouter.post('/notifications', requireAdmin, requireAdminStepUp, createRateLimiter(60 * 1000, 10, 'Please wait before sending another notification.'), async (req: Request, res: Response) => {
  try {
    const result = await sendAdminNotification(req.body)
    res.json({ok:true, count:result.sentCount, sentCount:result.sentCount, replayed:result.replayed})
    setImmediate(() => { void emitAdminNotificationBatch(result).catch(() => console.error('[notifications] Live update failed; notifications remain in merchant inboxes.')) })
  } catch (err) {
    if (err instanceof NotificationInputError) return res.status(err.status).json({ok:false, error:err.message, code:err.code})
    return sendInternalError(res, err, 'Could not send notification')
  }
})
