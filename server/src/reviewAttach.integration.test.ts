import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'net'
import crypto from 'crypto'
import { execSync } from 'node:child_process'

// ─── Safe database target resolution (never a shared Supabase database) ──────
const resolvedDbUrl =
  process.env.DATABASE_URL &&
  !process.env.DATABASE_URL.includes('supabase.com') &&
  !process.env.DATABASE_URL.includes('pooler')
    ? process.env.DATABASE_URL
    : 'postgresql://postgres:password@localhost:54329/postgres'

process.env.DATABASE_URL = resolvedDbUrl
process.env.DIRECT_URL = resolvedDbUrl
process.env.NODE_ENV = 'test'
process.env.TOKEN_PEPPER = process.env.TOKEN_PEPPER || 'test_token_pepper_32_characters_minimum!'
process.env.CREDENTIAL_ENCRYPTION_KEY = process.env.CREDENTIAL_ENCRYPTION_KEY || 'test_credential_encryption_key_32!'
process.env.OWNER_SECRET = process.env.OWNER_SECRET || 'ci_owner_secret_test_value_32_chars_long!'
process.env.AUTH_ALLOW_DEV_BYPASS = 'true'

function isPortReachable(urlStr: string): Promise<boolean> {
  try {
    const parsed = new URL(urlStr)
    const host = parsed.hostname || 'localhost'
    const port = parseInt(parsed.port || '5432', 10)
    return new Promise((resolve) => {
      const socket = net.createConnection({ host, port }, () => {
        socket.end()
        resolve(true)
      })
      socket.setTimeout(2000, () => {
        socket.destroy()
        resolve(false)
      })
      socket.on('error', () => resolve(false))
    })
  } catch {
    return Promise.resolve(false)
  }
}

const isDbOnline = await isPortReachable(resolvedDbUrl)

if (!isDbOnline) {
  console.warn(
    `[INTEGRATION SKIP] Skipping review attach tests: PostgreSQL server is offline at ${resolvedDbUrl}.`
  )
}

if (isDbOnline) {
  try {
    execSync('npx prisma migrate deploy', {
      env: { ...process.env, DATABASE_URL: resolvedDbUrl, DIRECT_URL: resolvedDbUrl },
      stdio: 'pipe',
    })
  } catch (err: any) {
    console.error('[integration] Migration deploy error:', err.message)
    if (process.env.CI) throw err
  }

  const { db } = await import('./db.js')
  const { hashPassword, createSessionToken } = await import('./services/authService.js')
  const { createCheckoutSession } = await import('./services/checkoutService.js')
  const { checkoutRouter } = await import('./routes/checkoutRoutes.js')
  const { transactionRouter } = await import('./routes/transactionRoutes.js')
  const express = (await import('express')).default

  async function createTestMerchant(prefix: string) {
    const id = `client_integ_${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
    return db.client.create({
      data: {
        id,
        email: `${prefix}_${Date.now()}@example-test.local`,
        slug: `slug_${id}`,
        businessName: `${prefix} Business`,
        firstName: 'TestFirst',
        lastName: 'TestLast',
        whatsappNumber: '+201099998888',
        passwordHash: hashPassword('SecurePass123!'),
        instapayHandle: `${prefix}@instapay`,
        apiKey: `api_key_${id}`,
        detectToken: `detect_token_${id}`,
        webhookUrl: `https://${prefix}.example.local/webhook`,
        webhookSecret: `whsec_${id}`,
        isActive: true,
        approvalStatus: 'APPROVED',
        subscriptionPlan: 'BASIC',
        isFreeTrial: false,
        txLimit: 100,
        subscriptionEndsAt: new Date(Date.now() + 86_400_000),
      },
    })
  }

  async function startApp(mount: (app: any) => void) {
    const app = express()
    app.use(express.json())
    mount(app)
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
    })
    const port = (server.address() as net.AddressInfo).port
    return { server, base: `http://127.0.0.1:${port}` }
  }

  test('real-db: hosted checkout withholds transfer details until the payer handle is confirmed', async () => {
    const merchant = await createTestMerchant('page_gate')
    const wallet = `010${String(Date.now()).slice(-8)}`
    await db.client.update({
      where: { id: merchant.id },
      data: { vodafoneCashNumber: wallet, vodafoneCashPaymentUrl: 'https://vf.eg/vfcash?id=mt&qrId=TestQr01' },
    })
    const refreshed = await db.client.findUniqueOrThrow({ where: { id: merchant.id } })

    // A merchant-created checkout that already names its payer keeps working.
    const apiOnly = await createCheckoutSession({
      client: refreshed,
      amountEgp: 200,
      senderHandle: '01100001111',
    })
    assert.ok(apiOnly.deepLinkUrl.startsWith('http'), 'the create response keeps its deep link for integrations')

    // A customer-choice checkout names no payer, so the page must stay closed.
    const hosted = await createCheckoutSession({
      client: refreshed,
      amountEgp: 150,
      paymentMethod: 'CUSTOMER_CHOICE',
    })
    assert.equal(hosted.deepLinkUrl, '', 'a choice checkout never carries a deep link before selection')

    const { server, base } = await startApp((app) => app.use('/checkout', checkoutRouter))
    try {
      const apiOnlyView = await (await fetch(`${base}/checkout/${apiOnly.sessionId}`)).json() as any
      assert.equal(apiOnlyView.checkout.requiresSenderHandle, false)
      assert.equal(apiOnlyView.checkout.deepLinkUrl, apiOnly.deepLinkUrl)

      const hostedView = await (await fetch(`${base}/checkout/${hosted.sessionId}`)).json() as any
      assert.equal(hostedView.checkout.requiresSenderHandle, true)
      assert.equal(hostedView.checkout.deepLinkUrl, '', 'no transfer destination before the handle is confirmed')
      assert.equal(hostedView.checkout.recipientHandle, refreshed.instapayHandle)

      // The customer picks Vodafone Cash, which records the sending wallet.
      const selection = await fetch(`${base}/checkout/${hosted.sessionId}/vodafone-cash`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senderPhone: '01100002222' }),
      })
      assert.equal(selection.status, 200)

      const afterSelection = await (await fetch(`${base}/checkout/${hosted.sessionId}`)).json() as any
      assert.equal(afterSelection.checkout.requiresSenderHandle, false)
      assert.ok(afterSelection.checkout.deepLinkUrl.startsWith('http'), 'the destination appears once the payer is known')
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
    }
  })

  test('real-db: attaching an unmatched payment re-checks every guard and settles the checkout', async () => {
    const merchant = await createTestMerchant('attach')
    const payer = `012${String(Date.now()).slice(-8)}`

    const open = await createCheckoutSession({ client: merchant, amountEgp: 150, senderHandle: payer })

    const payment = (overrides: Record<string, unknown> = {}) => db.mismatchedPayment.create({
      data: {
        clientId: merchant.id,
        senderHandle: payer,
        amountEgp: 150,
        amountCents: 15_000,
        reference: `ref_${crypto.randomBytes(4).toString('hex')}`,
        paymentMethod: 'INSTAPAY',
        ...overrides,
      },
    })

    const matching = await payment()
    const short = await payment({ amountEgp: 100, amountCents: 10_000 })
    const wrongMethod = await payment({ paymentMethod: 'VODAFONE_CASH' })
    const alreadyResolved = await payment({ status: 'RESOLVED' })

    const session = await createSessionToken(merchant.id)
    const { server, base } = await startApp((app) => app.use('/api/transactions', transactionRouter))
    const attach = (paymentId: string, sessionId: string) => fetch(`${base}/api/transactions/review-queue/${paymentId}/attach`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` },
      body: JSON.stringify({ sessionId }),
    })
    try {
      assert.equal((await attach('does_not_exist', open.sessionId)).status, 404)
      assert.equal((await attach(matching.id, 'does_not_exist')).status, 404)
      assert.equal((await attach(wrongMethod.id, open.sessionId)).status, 409, 'payment method must match')
      const shortRes = await attach(short.id, open.sessionId)
      assert.equal(shortRes.status, 409)
      assert.equal((await shortRes.json() as any).code, 'UNDERPAID')
      assert.equal((await attach(alreadyResolved.id, open.sessionId)).status, 409, 'a resolved payment cannot be attached twice')

      // Nothing above settled anything.
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { sessionId: open.sessionId } })).status, 'PENDING')
      assert.equal(await db.webhookLog.count({ where: { clientId: merchant.id } }), 0)

      const ok = await attach(matching.id, open.sessionId)
      assert.equal(ok.status, 200)
      const okBody = await ok.json() as any
      assert.equal(okBody.settledExpiredCheckout, false)

      const settled = await db.transaction.findUniqueOrThrow({ where: { sessionId: open.sessionId } })
      assert.equal(settled.status, 'CONFIRMED')
      assert.equal(settled.detectedAmountCents, 15_000)
      assert.equal(settled.detectedRef, matching.reference)

      const resolved = await db.mismatchedPayment.findUniqueOrThrow({ where: { id: matching.id } })
      assert.equal(resolved.status, 'RESOLVED')
      assert.equal(resolved.resolvedSessionId, open.sessionId)
      assert.ok(resolved.resolvedAt)

      assert.equal(await db.webhookLog.count({ where: { clientId: merchant.id } }), 1, 'the confirmation is queued like any other')
      assert.equal((await attach(matching.id, open.sessionId)).status, 409, 'the same payment cannot be attached twice')
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
    }
  })

  test('real-db: attaching to an expired checkout settles it and says so', async () => {
    const merchant = await createTestMerchant('attach_expired')
    const payer = `015${String(Date.now()).slice(-8)}`
    const checkout = await createCheckoutSession({ client: merchant, amountEgp: 75, senderHandle: payer })
    await db.transaction.update({
      where: { sessionId: checkout.sessionId },
      data: { status: 'EXPIRED', expiresAt: new Date(Date.now() - 60_000) },
    })
    const payment = await db.mismatchedPayment.create({
      data: {
        clientId: merchant.id,
        senderHandle: payer,
        amountEgp: 75,
        amountCents: 7_500,
        reference: `ref_${crypto.randomBytes(4).toString('hex')}`,
        paymentMethod: 'INSTAPAY',
      },
    })
    const session = await createSessionToken(merchant.id)
    const { server, base } = await startApp((app) => app.use('/api/transactions', transactionRouter))
    try {
      const res = await fetch(`${base}/api/transactions/review-queue/${payment.id}/attach`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` },
        body: JSON.stringify({ sessionId: checkout.sessionId }),
      })
      assert.equal(res.status, 200)
      assert.equal((await res.json() as any).settledExpiredCheckout, true)
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { sessionId: checkout.sessionId } })).status, 'CONFIRMED')
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
    }
  })
}
