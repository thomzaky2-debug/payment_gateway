import test from 'node:test'
import assert from 'node:assert/strict'

// Secrets must exist before the auth service is imported, so the imports below
// are dynamic.
process.env.NODE_ENV = 'test'
process.env.TOKEN_PEPPER = process.env.TOKEN_PEPPER || 'test_token_pepper_32_characters_minimum!'
process.env.CREDENTIAL_ENCRYPTION_KEY = process.env.CREDENTIAL_ENCRYPTION_KEY || 'test_credential_encryption_key_32!'
process.env.OWNER_SECRET = process.env.OWNER_SECRET || 'ci_owner_secret_test_value_32_chars_long!'

// A revoked notification listener must reach the dashboard as its own state,
// not as a quiet phone with frozen counters.

test('the heartbeat stores whether the phone can read notifications', async (t) => {
  const express = (await import('express')).default
  const { db } = await import('../db.js')
  const { settingsRouter } = await import('./settingsRoutes.js')

  const saved = { client: (db as any).client, detectorDevice: (db as any).detectorDevice, authSession: (db as any).authSession }
  t.after(() => Object.assign(db as any, saved))

  const merchantId = 'client_heartbeat_test'
  ;(db as any).client = {
    findUnique: async () => ({
      id: merchantId, businessName: 'Heartbeat', approvalStatus: 'APPROVED', isActive: true,
      subscriptionPlan: 'BASIC', isFreeTrial: false, txLimit: 100,
      subscriptionEndsAt: new Date(Date.now() + 86_400_000),
    }),
  }
  ;(db as any).authSession = {
    findUnique: async () => ({
      id: 's_hb', kind: 'MERCHANT', clientId: merchantId, revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000), lastSeenAt: new Date(),
    }),
    update: async () => ({}),
    create: async ({ data }: any) => data,
  }
  const stored: any[] = []
  ;(db as any).detectorDevice = {
    findUnique: async () => null,
    upsert: async (args: any) => {
      stored.push(args)
      return { id: 'dev_hb', deviceId: args.where.clientId_deviceId.deviceId, lastSeenAt: new Date() }
    },
  }

  const app = express()
  app.use(express.json())
  app.use('/api/settings', settingsRouter)
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const port = (server.address() as { port: number }).port

  // Any ims_ token resolves to the stubbed session above.
  const token = 'ims_heartbeat_test_token'
  const send = (body: unknown) => fetch(`http://127.0.0.1:${port}/api/settings/detector/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })

  const off = await send({ deviceId: 'phone-1', listenerEnabled: false, unreadNotifications: 3 })
  assert.equal(off.status, 200)
  assert.equal(stored.at(-1).update.listenerEnabled, false)

  const on = await send({ deviceId: 'phone-1', listenerEnabled: true })
  assert.equal(on.status, 200)
  assert.equal(stored.at(-1).update.listenerEnabled, true)

  // An older app that does not send the field must not flip the stored value.
  const legacy = await send({ deviceId: 'phone-1' })
  assert.equal(legacy.status, 200)
  assert.equal('listenerEnabled' in stored.at(-1).update, false)

  // Missing disclosure consent must report listenerEnabled=false even if Android access is still on.
  const noConsent = await send({ deviceId: 'phone-1', listenerEnabled: true, consentGranted: false })
  assert.equal(noConsent.status, 200)
  assert.equal(stored.at(-1).update.listenerEnabled, false)
})

test('heartbeat emits real-time detector:heartbeat event to the merchant Socket.IO room', async (t) => {
  const express = (await import('express')).default
  const { createServer } = await import('node:http')
  const { io: ioClient } = await import('socket.io-client')
  const { db } = await import('../db.js')
  const { settingsRouter } = await import('./settingsRoutes.js')
  const { initSocketIO } = await import('../services/notificationService.js')

  const saved = { client: (db as any).client, detectorDevice: (db as any).detectorDevice, authSession: (db as any).authSession }
  t.after(() => Object.assign(db as any, saved))

  const merchantId = 'client_heartbeat_ws_test'
  ;(db as any).client = {
    findUnique: async () => ({
      id: merchantId, businessName: 'Heartbeat WS', approvalStatus: 'APPROVED', isActive: true,
      subscriptionPlan: 'BASIC', isFreeTrial: false, txLimit: 100,
      subscriptionEndsAt: new Date(Date.now() + 86_400_000),
    }),
  }
  ;(db as any).authSession = {
    findUnique: async () => ({
      id: 's_hb_ws', kind: 'MERCHANT', clientId: merchantId, revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000), lastSeenAt: new Date(),
    }),
    update: async () => ({}),
    create: async ({ data }: any) => data,
  }
  const now = new Date()
  ;(db as any).detectorDevice = {
    findUnique: async () => null,
    upsert: async (args: any) => ({
      id: 'dev_hb_ws',
      deviceId: args.where.clientId_deviceId.deviceId,
      name: 'Pixel Test',
      appVersion: '1.4.2',
      androidVersion: '14',
      lastSeenAt: now,
      lastIp: '127.0.0.1',
      revokedAt: null,
      createdAt: now,
      updatedAt: now,
      unreadNotifications: 0,
      droppedNotifications: 0,
      lastUnreadAt: null,
      listenerEnabled: true,
    }),
  }

  const app = express()
  app.use(express.json())
  app.use('/api/settings', settingsRouter)
  const server = createServer(app)
  const io = initSocketIO(server, ['http://127.0.0.1'])
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  const token = 'ims_heartbeat_ws_token'

  const clientSocket = ioClient(`http://127.0.0.1:${port}`, {
    auth: { token },
    transports: ['websocket'],
    reconnection: false,
  })
  t.after(async () => {
    clientSocket.disconnect()
    await new Promise<void>((resolve) => io.close(() => resolve()))
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  await new Promise<void>((resolve, reject) => {
    clientSocket.once('connect', () => resolve())
    clientSocket.once('connect_error', reject)
  })

  const eventPromise = new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for detector:heartbeat')), 3000)
    clientSocket.once('detector:heartbeat', (payload: any) => {
      clearTimeout(timer)
      resolve(payload)
    })
  })

  const res = await fetch(`http://127.0.0.1:${port}/api/settings/detector/heartbeat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ deviceId: 'phone-ws-1', listenerEnabled: true, appVersion: '1.4.2' }),
  })
  assert.equal(res.status, 200)

  const payload = await eventPromise
  assert.equal(payload.deviceId, 'phone-ws-1')
  assert.equal(payload.listenerEnabled, true)
  assert.equal(payload.appVersion, '1.4.2')
  assert.ok(payload.lastSeenAt)
})
