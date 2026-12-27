import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'net'
import crypto from 'crypto'
import { execSync } from 'node:child_process'

// ─── 0. Safe Database Target Resolution ──────────────────────────────────────
// NEVER connect to remote/shared Supabase database!
const resolvedDbUrl =
  process.env.DATABASE_URL &&
  !process.env.DATABASE_URL.includes('supabase.com') &&
  !process.env.DATABASE_URL.includes('pooler')
    ? process.env.DATABASE_URL
    : 'postgresql://postgres:password@localhost:54329/postgres'

if (resolvedDbUrl.includes('supabase.com') || resolvedDbUrl.includes('pooler')) {
  throw new Error(
    '[SAFETY CRITICAL] Integration tests must NEVER connect to a remote or shared Supabase database! Use only CI Postgres or local embedded-postgres.'
  )
}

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
    `[INTEGRATION SKIP] Skipping Vodafone Cash amount tests: PostgreSQL server is offline at ${resolvedDbUrl}. (To run locally, start local-deploy embedded postgres on port 54329.)`
  )
}

if (isDbOnline) {
  // Same guard as the mobile backend integration suite: the schema must exist
  // before the first insert, so this file can run on its own.
  try {
    execSync('npx prisma migrate deploy', {
      env: { ...process.env, DATABASE_URL: resolvedDbUrl, DIRECT_URL: resolvedDbUrl },
      stdio: 'pipe',
    })
  } catch (err: any) {
    console.error('[integration] Migration deploy error:', err.message)
    if (process.env.CI) throw err
  }

  const { db } = await import('../db.js')
  const { hashPassword } = await import('./authService.js')
  const { createCheckoutSession } = await import('./checkoutService.js')
  const { recordVodafoneCashReceipt } = await import('./vodafoneCashService.js')
  const { confirmOrdinaryCheckout } = await import('./settlementService.js')
  const { canMerchantResolveTransaction } = await import('../policies/transactionPolicy.js')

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

  test('real-db: Vodafone Cash under and over payments reach review and settle', async () => {
    // Unique per run: vodafoneCashNumber is unique across merchants, so a fixed
    // number makes the second run fail on a database the first run left behind.
    const suffix = String(Date.now()).slice(-8)
    const wallet = `010${suffix}`
    const payer = `011${suffix}`
    const created = await createTestMerchant('vodafone-amount')
    const device = await db.detectorDevice.create({
      data: { clientId: created.id, deviceId: 'test-amount-detector' },
    })
    let merchant = await db.client.update({
      where: { id: created.id },
      data: { vodafoneCashNumber: wallet, vodafoneCashDeviceId: device.deviceId },
    })

    const openCheckout = (amountEgp: number) => createCheckoutSession({
      client: merchant,
      amountEgp,
      paymentMethod: 'VODAFONE_CASH',
      senderPhone: payer,
    })
    const receipt = (amountCents: number, reference: string) => ({
      senderPhone: payer,
      recipientPhone: wallet,
      amountCents,
      reference,
      occurredAt: new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString(),
    })
    const transactionFor = (sessionId: string) => db.transaction.findFirstOrThrow({ where: { sessionId } })

    // ── Underpaid: 140.00 against a 150.00 checkout ─────────────────────────
    const under = await openCheckout(150)
    assert.equal(await recordVodafoneCashReceipt(merchant, device, receipt(14_000, '015876500101')), 'UNDERPAID')
    const underTx = await transactionFor(under.sessionId)
    assert.equal(underTx.status, 'UNDERPAID')
    assert.equal(underTx.detectedAmountEgp, 140)
    assert.equal(underTx.detectedAmountCents, 14_000)
    assert.equal(
      await db.webhookLog.count({ where: { clientId: merchant.id, event: 'payment.underpaid' } }),
      1,
      'an underpaid receipt notifies the merchant backend'
    )
    assert.equal(
      (await db.incomingPaymentEvent.findFirstOrThrow({ where: { clientId: merchant.id, reference: '015876500101' } })).result,
      'UNDERPAID'
    )
    assert.equal(canMerchantResolveTransaction(underTx), true, 'the merchant can settle it from Review')
    const underSettled = await confirmOrdinaryCheckout({
      transactionId: underTx.id,
      clientId: merchant.id,
      paymentMethod: 'VODAFONE_CASH',
      allowedStatuses: [underTx.status],
      detectedRef: underTx.detectedRef,
      detectedAmountEgp: underTx.detectedAmountEgp,
      detectedAmountCents: underTx.detectedAmountCents,
    })
    assert.equal(underSettled?.newlyConfirmed, true)
    assert.equal((await transactionFor(under.sessionId)).status, 'CONFIRMED')

    // ── Overpaid: 300.00 against a 150.00 checkout ──────────────────────────
    const over = await openCheckout(150)
    assert.equal(await recordVodafoneCashReceipt(merchant, device, receipt(30_000, '015876500102')), 'OVERPAID')
    const overTx = await transactionFor(over.sessionId)
    assert.equal(overTx.status, 'OVERPAID')
    assert.equal(overTx.detectedAmountEgp, 300)
    assert.equal(
      await db.webhookLog.count({ where: { clientId: merchant.id, event: 'payment.overpaid' } }),
      1,
      'an overpaid receipt notifies the merchant backend'
    )
    assert.equal(canMerchantResolveTransaction(overTx), true)
    const overSettled = await confirmOrdinaryCheckout({
      transactionId: overTx.id,
      clientId: merchant.id,
      paymentMethod: 'VODAFONE_CASH',
      allowedStatuses: [overTx.status],
      detectedRef: overTx.detectedRef,
      detectedAmountEgp: overTx.detectedAmountEgp,
      detectedAmountCents: overTx.detectedAmountCents,
    })
    assert.equal(overSettled?.newlyConfirmed, true)
    assert.equal((await transactionFor(over.sessionId)).status, 'CONFIRMED')

    // ── Inside the merchant's overpayment limit: still settles directly ─────
    const withinLimit = await openCheckout(150)
    assert.equal(await recordVodafoneCashReceipt(merchant, device, receipt(17_000, '015876500103')), 'CONFIRMED')
    assert.equal((await transactionFor(withinLimit.sessionId)).status, 'CONFIRMED')

    // ── Inside an enabled underpayment tolerance: still settles directly ────
    merchant = await db.client.update({
      where: { id: merchant.id },
      data: { underpaidToleranceEnabled: true, underpaidToleranceEgp: 5 },
    })
    const withinTolerance = await openCheckout(150)
    assert.equal(await recordVodafoneCashReceipt(merchant, device, receipt(14_700, '015876500104')), 'CONFIRMED')
    assert.equal((await transactionFor(withinTolerance.sessionId)).status, 'CONFIRMED')

    // ── Exact amount is untouched ───────────────────────────────────────────
    const exact = await openCheckout(150)
    assert.equal(await recordVodafoneCashReceipt(merchant, device, receipt(15_000, '015876500105')), 'CONFIRMED')
    assert.equal((await transactionFor(exact.sessionId)).status, 'CONFIRMED')

    // ── No open checkout at all: still an orphan record, never a silent drop ─
    assert.equal(await recordVodafoneCashReceipt(merchant, device, receipt(15_000, '015876500106')), 'UNMATCHED')
    assert.equal(
      await db.mismatchedPayment.count({ where: { clientId: merchant.id, paymentMethod: 'VODAFONE_CASH', reference: '015876500106' } }),
      1
    )
  })
}
