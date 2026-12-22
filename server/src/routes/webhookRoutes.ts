import { Router, Request, Response } from 'express'
import { authenticateByDetectToken } from '../services/authService.js'
import { authenticateByDeviceToken } from '../services/deviceService.js'
import { NotificationInputError, processInstaPayNotification } from '../services/matcherService.js'
import { getRequestIp } from '../middleware/authToken.js'
import type { Client } from '@prisma/client'
import { recordVodafoneCashReceipt } from '../services/vodafoneCashService.js'

export const webhookRouter = Router()

webhookRouter.post('/vodafone-cash', async (req, res) => {
  try {
    const token = req.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1]
    if (!token) return res.status(401).json({ ok: false, error: 'Device credentials required.' })
    const auth = await authenticateByDeviceToken(token, getRequestIp(req))
    if (!auth.success) return res.status(401).json({ ok: false, error: 'Invalid detector credentials.' })
    const status = await recordVodafoneCashReceipt(auth.client, auth.device, req.body ?? {})
    if (status === 'INVALID') return res.status(400).json({ ok: false, error: 'Invalid receipt fields.' })
    return res.json({ ok: true, status })
  } catch {
    return res.status(503).json({ ok: false, error: 'Could not record receipt. Retry later.' })
  }
})

/**
 * Android Detector Webhook Ingestion Endpoint
 *
 * Accepts either:
 * 1. Per-device credentials (deviceToken) via Authorization: Bearer npdt_...
 * 2. Legacy shared detectToken until LEGACY_DETECT_TOKEN_SUNSET date.
 */
webhookRouter.post('/instapay', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization
    const bearerMatch = authHeader?.match(/^Bearer\s+([^\s]+)$/i)
    const token = bearerMatch?.[1]

    if (!token) {
      return res.status(401).json({ ok: false, error: 'Unauthorized. Missing authentication token.' })
    }

    let client: Client | null = null

    // 1. Try per-device credential authentication first
    const deviceAuth = await authenticateByDeviceToken(token, getRequestIp(req))
    if (deviceAuth.success) {
      client = deviceAuth.client
    } else {
      const failed = deviceAuth as { success: false; error: string }
      if (failed.error === 'DEVICE_REVOKED') {
        return res.status(401).json({ ok: false, error: 'Unauthorized. Device is revoked.' })
      }
      if (failed.error === 'MERCHANT_INACTIVE') {
        return res.status(401).json({ ok: false, error: 'Unauthorized. Merchant account is inactive.' })
      }
    }

    // 2. If not a device token, evaluate legacy detectToken
    if (!client) {
      const legacyClient = await authenticateByDetectToken(token)
      if (legacyClient) {
        // Enforce legacy detect token sunset policy:
        // Before LEGACY_DETECT_TOKEN_SUNSET: legacy token works.
        // At and after it: legacy token is rejected for every client.
        const sunsetStr = process.env.LEGACY_DETECT_TOKEN_SUNSET
        if (sunsetStr) {
          const sunsetDate = new Date(sunsetStr)
          if (Number.isFinite(sunsetDate.getTime()) && Date.now() >= sunsetDate.getTime()) {
            return res.status(401).json({
              ok: false,
              error: 'Unauthorized. Legacy detectToken has been sunset. Please use a per-device credential.',
            })
          }
        }
        client = legacyClient
      }
    }

    if (!client) {
      return res.status(401).json({ ok: false, error: 'Unauthorized. Invalid authentication token.' })
    }

    const {
      amountEgp,
      senderHandle,
      reference,
      text,
      notificationTimestamp,
      deviceId,
      appVersion,
      androidVersion,
      eventId,
    } = req.body ?? {}

    const result = await processInstaPayNotification({
      client,
      amountEgp,
      senderHandle,
      reference,
      rawText: text,
      notificationTimestamp,
      deviceId,
      appVersion,
      androidVersion,
      requestIp: getRequestIp(req),
      eventId: eventId || req.get('x-instapay-event-id') || null,
    })

    if (result.reason === 'DUPLICATE_IN_FLIGHT') {
      return res.status(503).json({ ok: false, error: 'This receipt is being processed. Retry later.' })
    }
    return res.json(result)
  } catch (err: unknown) {
    if (err instanceof NotificationInputError) return res.status(400).json({ ok: false, error: err.message })
    console.error('[webhook/instapay] Processing error:', err)
    return res.status(503).json({
      ok: false,
      error: 'Could not record receipt. Retry later.',
    })
  }
})
