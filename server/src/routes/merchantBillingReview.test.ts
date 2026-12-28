import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import express from 'express'
import { db } from '../db.js'
import { transactionRouter } from './transactionRoutes.js'
import { planRouter } from './planRoutes.js'
import { adminRouter } from './adminRoutes.js'
import { ownerCredentialFingerprint } from '../services/authService.js'
function mockMethod(t: any, delegate: any, name: string, implementation: any) {
  const original = delegate[name]
  delegate[name] = implementation
  t.after(() => { delegate[name] = original })
}


process.env.TOKEN_PEPPER = 'test-billing-review-pepper-at-least-32-characters'

test('merchant review shows unpaid expired checkout history separately; billing validates pages and requires authentication', async t => {
  mockMethod(t, db.authSession, 'findUnique', async () => ({ id: 'session', kind: 'MERCHANT', clientId: 'merchant', expiresAt: new Date(Date.now() + 60000), lastSeenAt: new Date(), revokedAt: null }))
  mockMethod(t, db.authSession, 'updateMany', async () => ({ count: 1 }))
  mockMethod(t, db.client, 'findUnique', async () => ({ id: 'merchant', approvalStatus: 'APPROVED', isActive: true, subscriptionPlan: 'BASIC', isFreeTrial: false }))
  mockMethod(t, db.transaction, 'updateMany', async ({ where }: any) => {
    assert.equal(where.clientId, 'merchant')
    assert.equal(where.status, 'PENDING')
    return { count: 6 }
  })
  mockMethod(t, db.mismatchedPayment, 'findMany', async ({ where }: any) => {
    assert.equal(where.clientId, 'merchant')
    return []
  })
  mockMethod(t, db.transaction, 'findMany', async ({ where }: any) => {
    assert.equal(where.clientId, 'merchant')
    assert.equal(where.purpose, 'CHECKOUT')
    assert.equal(where.subscriptionPlanName, null)
    if (where.status === 'EXPIRED') {
      assert.equal(where.detectedAmountEgp, null)
      return Array.from({ length: 6 }, (_, i) => ({ id: `expired-${i}`, status: 'EXPIRED', detectedAmountEgp: null }))
    }
    return []
  })
  const app = express()
  app.use('/transactions', transactionRouter)
  app.use('/subscription', planRouter)
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const base = `http://127.0.0.1:${(server.address() as any).port}`
    const headers = { Authorization: 'Bearer ims_test-billing' }
    const response = await fetch(`${base}/transactions/review-queue`, { headers })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.json() as any
    assert.equal(body.reviewQueue.expiredCheckouts.length, 6)
    assert.equal(body.reviewQueue.latePayments.length, 0)
    assert.equal(body.reviewQueue.allTransactions.length, 0)
    assert.equal((await fetch(`${base}/subscription/history`)).status, 401)
    assert.equal((await fetch(`${base}/subscription/history?page=-1`, { headers })).status, 400)
    assert.equal((await fetch(`${base}/subscription/history?page=1.5`, { headers })).status, 400)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('admin duration edits never restart merchant trials and reassigning a used trial is rejected', async t => {
  const previousPassword = process.env.ADMIN_PASSWORD
  process.env.ADMIN_PASSWORD = 'test-admin-billing-password'
  t.after(() => { if (previousPassword === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = previousPassword })
  // Plan edits are sensitive: the owner session must have stepped up recently.
  mockMethod(t, db.authSession, 'findUnique', async () => ({ id: 'owner', kind: 'OWNER', expiresAt: new Date(Date.now() + 60000), lastSeenAt: new Date(), revokedAt: null, credentialFingerprint: ownerCredentialFingerprint(process.env.ADMIN_PASSWORD!), stepUpExpiresAt: new Date(Date.now() + 60000) }))
  const trialPlan = { name: 'FREE_TRIAL', priceEgp: 0, periodDays: 14, maxTransactions: 20, isActive: true }
  mockMethod(t, db.plan, 'findUnique', async () => trialPlan)
  mockMethod(t, db.plan, 'update', async ({ data }: any) => ({ ...trialPlan, ...data }))
  mockMethod(t, db.plan, 'upsert', async ({ update }: any) => ({ ...trialPlan, ...update }))
  mockMethod(t, db.auditLog, 'create', async () => ({}))
  mockMethod(t, db.client, 'findMany', async () => { throw new Error('Duration edits must not restart existing trials') })
  mockMethod(t, db.client, 'update', async () => { throw new Error('Used trial must not be reassigned') })
  let claims = 0
  mockMethod(t, db.client, 'updateMany', async ({ where, data }: any) => {
    claims++
    assert.equal(where.id, 'merchant')
    assert.equal(where.trialRedeemedAt, null)
    assert.equal(where.subscriptionEndsAt, null)
    assert.ok(data.trialRedeemedAt instanceof Date)
    return { count: 0 }
  })
  const app = express()
  app.use(express.json())
  app.use('/admin', adminRouter)
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const base = `http://127.0.0.1:${(server.address() as any).port}/admin`
    const headers = { Authorization: 'Bearer ios_test-owner-billing', 'Content-Type': 'application/json' }
    for (const path of ['/trial', '/plans']) {
      const response = await fetch(`${base}${path}`, { method: 'PATCH', headers, body: JSON.stringify({ name: 'FREE_TRIAL', periodDays: 30 }) })
      assert.equal(response.status, 200)
    }
    assert.equal(claims, 0)
    const response = await fetch(`${base}/clients/merchant/plan`, { method: 'POST', headers, body: JSON.stringify({ planName: 'FREE_TRIAL' }) })
    assert.equal(response.status, 409)
    assert.equal(claims, 1)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('enterprise callback endpoint validates input, requires auth, and logs audit entry', async t => {
  const savedEnv = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
  }
  delete process.env.RESEND_API_KEY
  delete process.env.SMTP_HOST
  delete process.env.SMTP_USER
  delete process.env.SMTP_PASS
  t.after(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  mockMethod(t, db.authSession, 'findUnique', async () => ({
    id: 'session-enterprise',
    kind: 'MERCHANT',
    clientId: 'merchant-ent',
    expiresAt: new Date(Date.now() + 60000),
    lastSeenAt: new Date(),
    revokedAt: null,
  }))
  mockMethod(t, db.authSession, 'updateMany', async () => ({ count: 1 }))
  mockMethod(t, db.client, 'findUnique', async () => ({
    id: 'merchant-ent',
    businessName: 'Enterprise Shop',
    email: 'owner@enterprise.test',
    whatsappNumber: '+201001234567',
    approvalStatus: 'APPROVED',
    isActive: true,
    subscriptionPlan: 'PRO',
    isFreeTrial: false,
  }))
  mockMethod(t, db.publicSiteSettings, 'findUnique', async () => null)
  const audits: Array<{ action: string; details: string }> = []
  mockMethod(t, db.auditLog, 'create', async ({ data }: any) => {
    audits.push(data)
    return { id: 'audit-1', ...data }
  })

  const app = express()
  app.use(express.json())
  app.use('/subscription', planRouter)
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const base = `http://127.0.0.1:${(server.address() as any).port}/subscription`
    const headers = { Authorization: 'Bearer ims_test-enterprise', 'Content-Type': 'application/json' }

    assert.equal((await fetch(`${base}/enterprise-inquiry`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401)
    assert.equal((await fetch(`${base}/enterprise-inquiry`, { method: 'POST', headers, body: JSON.stringify({ note: 'x'.repeat(501) }) })).status, 400)
    assert.equal((await fetch(`${base}/enterprise-inquiry`, { method: 'POST', headers, body: JSON.stringify({ phone: '1'.repeat(33) }) })).status, 400)

    const res = await fetch(`${base}/enterprise-inquiry`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ phone: '+201099998888', note: '50k tx/month, afternoon call' }),
    })
    assert.equal(res.status, 200)
    const body = await res.json() as any
    assert.equal(body.ok, true)
    assert.equal(audits.length, 1)
    assert.equal(audits[0].action, 'ENTERPRISE_CALLBACK_REQUESTED')
    assert.match(audits[0].details, /Enterprise Shop/)
    assert.match(audits[0].details, /owner@enterprise\.test/)
    assert.match(audits[0].details, /\+201099998888/)
    assert.match(audits[0].details, /50k tx\/month/)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('subscription checkout uses CLIENT_URL without fabricating checkout subdomain and supports Vodafone Cash choice', async t => {
  const savedClientUrl = process.env.CLIENT_URL
  const savedSubdomainUrl = process.env.CHECKOUT_SUBDOMAIN_URL
  const savedPlatformVodafone = process.env.PLATFORM_VODAFONE_CASH_NUMBER
  process.env.CLIENT_URL = 'https://nilepay.example.test'
  delete process.env.CHECKOUT_SUBDOMAIN_URL
  process.env.PLATFORM_VODAFONE_CASH_NUMBER = '+201012345678'
  t.after(() => {
    if (savedClientUrl === undefined) delete process.env.CLIENT_URL; else process.env.CLIENT_URL = savedClientUrl
    if (savedSubdomainUrl === undefined) delete process.env.CHECKOUT_SUBDOMAIN_URL; else process.env.CHECKOUT_SUBDOMAIN_URL = savedSubdomainUrl
    if (savedPlatformVodafone === undefined) delete process.env.PLATFORM_VODAFONE_CASH_NUMBER; else process.env.PLATFORM_VODAFONE_CASH_NUMBER = savedPlatformVodafone
  })

  const { checkoutRouter } = await import('./checkoutRoutes.js')
  const merchant = {
    id: 'merchant-sub',
    businessName: 'Sub Shop',
    email: 'sub@shop.test',
    approvalStatus: 'APPROVED',
    isActive: true,
    subscriptionPlan: 'FREE_TRIAL',
    isFreeTrial: true,
    checkoutTtlMin: 10,
    instapayHandle: 'shop@instapay',
    vodafoneCashNumber: null,
    vodafoneCashPaymentUrl: null,
  }
  let storedTx: any = null
  mockMethod(t, db.authSession, 'findUnique', async () => ({
    id: 'session-sub',
    kind: 'MERCHANT',
    clientId: merchant.id,
    expiresAt: new Date(Date.now() + 60000),
    lastSeenAt: new Date(),
    revokedAt: null,
  }))
  mockMethod(t, db.authSession, 'updateMany', async () => ({ count: 1 }))
  mockMethod(t, db.client, 'findUnique', async () => merchant)
  mockMethod(t, db.plan, 'findUnique', async ({ where }: any) => {
    if (where.name === 'BASIC') return { name: 'BASIC', priceEgp: 199, periodDays: 30, maxTransactions: 50, isActive: true }
    return null
  })
  mockMethod(t, db.transaction, 'create', async ({ data }: any) => {
    storedTx = {
      id: 'tx-sub-1',
      sessionId: 'cmy_sub_test_1',
      createdAt: new Date(),
      paymentMethod: 'INSTAPAY',
      paymentMethodSelectedAt: null,
      detectedRef: null,
      detectedAmountEgp: null,
      detectedAmountCents: null,
      detectedAt: null,
      productCategory: null,
      items: null,
      returnUrl: null,
      ...data,
    }
    return storedTx
  })
  mockMethod(t, db.transaction, 'findUnique', async () => (storedTx ? { ...storedTx, client: merchant } : null))
  mockMethod(t, db.transaction, 'updateMany', async ({ where, data }: any) => {
    if (!storedTx || storedTx.id !== where.id || storedTx.purpose !== where.purpose || storedTx.allowPaymentChoice !== where.allowPaymentChoice) {
      return { count: 0 }
    }
    storedTx = { ...storedTx, ...data }
    return { count: 1 }
  })

  const app = express()
  app.use(express.json())
  app.use('/subscription', planRouter)
  app.use('/checkout', checkoutRouter)
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const base = `http://127.0.0.1:${(server.address() as any).port}`
    const headers = { Authorization: 'Bearer ims_test-sub', 'Content-Type': 'application/json' }

    const createRes = await fetch(`${base}/subscription/checkout`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ planName: 'BASIC' }),
    })
    assert.equal(createRes.status, 200)
    const createBody = await createRes.json() as any
    assert.equal(createBody.checkoutUrl, 'https://nilepay.example.test/pay/cmy_sub_test_1')
    assert.equal(storedTx.allowPaymentChoice, true)
    assert.equal(storedTx.senderHandle, 'pending@instapay')

    const getRes = await fetch(`${base}/checkout/cmy_sub_test_1`)
    assert.equal(getRes.status, 200)
    const getBody = await getRes.json() as any
    assert.equal(getBody.checkout.canChoosePaymentMethod, true)
    assert.equal(getBody.checkout.checkoutUrl, 'https://nilepay.example.test/pay/cmy_sub_test_1')
    assert.ok(getBody.checkout.secondsRemaining > 600)

    const vfRes = await fetch(`${base}/checkout/cmy_sub_test_1/vodafone-cash`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senderPhone: '01098765432' }),
    })
    assert.equal(vfRes.status, 200)
    const vfBody = await vfRes.json() as any
    assert.equal(vfBody.paymentMethod, 'VODAFONE_CASH')
    assert.equal(vfBody.recipientHandle, '01012345678')
    assert.equal(vfBody.senderHandle, '01098765432')
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
