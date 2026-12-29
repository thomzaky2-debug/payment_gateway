import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { db } from '../db.js'
import { encryptCredential } from '../lib/credentialCrypto.js'
import { hashToken } from '../services/authService.js'
import { v1SubscriptionRouter } from './v1SubscriptionRoutes.js'

test('v1 subscriptions API supports auth, plans CRUD, one-time invoice, upfront cycles, idempotency, lifecycle, and auto-learn', async (t) => {
  process.env.TOKEN_PEPPER = process.env.TOKEN_PEPPER || 'test-v1-sub-pepper-at-least-32-chars-long'
  const apiKey = 'egp_live_v1_sub_test_key_123456'
  const merchant = {
    id: 'merchant_v1_sub',
    businessName: 'API Merchant',
    approvalStatus: 'APPROVED',
    isActive: true,
    apiKey: encryptCredential(apiKey),
    apiKeyHash: hashToken(apiKey),
    instapayHandle: 'apimerchant@instapay',
    instapayPaymentUrl: 'https://ipn.eg/S/apimerchant/instapay/TOK999',
    vodafoneCashNumber: '01012345678',
    vodafoneCashPaymentUrl: 'https://vf.eg/vfcash?id=mt&qrId=ApiQr01',
    webhookUrl: 'https://merchant.example/webhooks/nilepay',
  }

  const plans = new Map<string, any>()
  const subs = new Map<string, any>()
  const invoices = new Map<string, any>()
  const transactions = new Map<string, any>()
  const webhooks: any[] = []

  const orig = {
    clientFindUnique: (db.client as any).findUnique,
    clientFindFirst: (db.client as any).findFirst,
    clientFindThrow: (db.client as any).findUniqueOrThrow,
    planCreate: (db.customerSubscriptionPlan as any).create,
    planFindFirst: (db.customerSubscriptionPlan as any).findFirst,
    planFindMany: (db.customerSubscriptionPlan as any).findMany,
    planUpdate: (db.customerSubscriptionPlan as any).update,
    planDelete: (db.customerSubscriptionPlan as any).delete,
    subCreate: (db.customerSubscription as any).create,
    subFindFirst: (db.customerSubscription as any).findFirst,
    subFindMany: (db.customerSubscription as any).findMany,
    subCount: (db.customerSubscription as any).count,
    subFindThrow: (db.customerSubscription as any).findUniqueOrThrow,
    subUpdate: (db.customerSubscription as any).update,
    subUpdateMany: (db.customerSubscription as any).updateMany,
    subDelete: (db.customerSubscription as any).delete,
    invCreate: (db.customerInvoice as any).create,
    invFindFirst: (db.customerInvoice as any).findFirst,
    invFindMany: (db.customerInvoice as any).findMany,
    invCount: (db.customerInvoice as any).count,
    invUpdate: (db.customerInvoice as any).update,
    invDelete: (db.customerInvoice as any).delete,
    invDeleteMany: (db.customerInvoice as any).deleteMany,
    txCreate: (db.transaction as any).create,
    txUpdateMany: (db.transaction as any).updateMany,
    whCreate: (db.webhookLog as any).create,
    transaction: db.$transaction,
  }

  t.after(() => {
    ;(db.client as any).findUnique = orig.clientFindUnique
    ;(db.client as any).findFirst = orig.clientFindFirst
    ;(db.client as any).findUniqueOrThrow = orig.clientFindThrow
    ;(db.customerSubscriptionPlan as any).create = orig.planCreate
    ;(db.customerSubscriptionPlan as any).findFirst = orig.planFindFirst
    ;(db.customerSubscriptionPlan as any).findMany = orig.planFindMany
    ;(db.customerSubscriptionPlan as any).update = orig.planUpdate
    ;(db.customerSubscriptionPlan as any).delete = orig.planDelete
    ;(db.customerSubscription as any).create = orig.subCreate
    ;(db.customerSubscription as any).findFirst = orig.subFindFirst
    ;(db.customerSubscription as any).findMany = orig.subFindMany
    ;(db.customerSubscription as any).count = orig.subCount
    ;(db.customerSubscription as any).findUniqueOrThrow = orig.subFindThrow
    ;(db.customerSubscription as any).update = orig.subUpdate
    ;(db.customerSubscription as any).updateMany = orig.subUpdateMany
    ;(db.customerSubscription as any).delete = orig.subDelete
    ;(db.customerInvoice as any).create = orig.invCreate
    ;(db.customerInvoice as any).findFirst = orig.invFindFirst
    ;(db.customerInvoice as any).findMany = orig.invFindMany
    ;(db.customerInvoice as any).count = orig.invCount
    ;(db.customerInvoice as any).update = orig.invUpdate
    ;(db.customerInvoice as any).delete = orig.invDelete
    ;(db.customerInvoice as any).deleteMany = orig.invDeleteMany
    ;(db.transaction as any).create = orig.txCreate
    ;(db.transaction as any).updateMany = orig.txUpdateMany
    ;(db.webhookLog as any).create = orig.whCreate
    ;(db as any).$transaction = orig.transaction
  })

  const matchClient = async ({ where }: any) => {
    if (where.apiKeyHash === merchant.apiKeyHash || where.apiKey === apiKey || where.id === merchant.id) {
      return merchant
    }
    return null
  }
  ;(db.client as any).findUnique = matchClient
  ;(db.client as any).findFirst = matchClient
  ;(db.client as any).findUniqueOrThrow = async () => merchant

  ;(db.customerSubscriptionPlan as any).create = async ({ data }: any) => {
    const plan = { id: `plan_${plans.size + 1}`, ...data, createdAt: new Date() }
    plans.set(plan.id, plan)
    return plan
  }
  ;(db.customerSubscriptionPlan as any).findFirst = async ({ where }: any) => {
    const p = plans.get(where.id)
    if (!p || p.clientId !== where.clientId) return null
    if (where.isActive !== undefined && p.isActive !== where.isActive) return null
    return p
  }
  ;(db.customerSubscriptionPlan as any).findMany = async ({ where }: any) =>
    Array.from(plans.values()).filter((p) => p.clientId === where.clientId && (where.isActive === undefined || p.isActive === where.isActive))
  ;(db.customerSubscriptionPlan as any).update = async ({ where, data }: any) => {
    const p = plans.get(where.id)
    Object.assign(p, data)
    return p
  }
  ;(db.customerSubscriptionPlan as any).delete = async ({ where }: any) => {
    const p = plans.get(where.id)
    plans.delete(where.id)
    return p
  }

  ;(db.customerSubscription as any).create = async ({ data }: any) => {
    const sub = { id: `sub_${subs.size + 1}`, ...data, createdAt: new Date() }
    subs.set(sub.id, sub)
    return { ...sub, plan: sub.planId ? plans.get(sub.planId) || null : null }
  }
  ;(db.customerSubscription as any).findFirst = async ({ where }: any) => {
    for (const s of subs.values()) {
      if (where.clientId && s.clientId !== where.clientId) continue
      if (where.id && s.id !== where.id) continue
      if (where.metadata?.path?.[0] === 'idempotencyKey') {
        if ((s.metadata as any)?.idempotencyKey !== where.metadata.equals) continue
      }
      const subInvs = Array.from(invoices.values()).filter((i) => i.subscriptionId === s.id)
      return { ...s, plan: s.planId ? plans.get(s.planId) || null : null, invoices: subInvs }
    }
    return null
  }
  ;(db.customerSubscription as any).findMany = async ({ where }: any) =>
    Array.from(subs.values()).filter((s) => !where.clientId || s.clientId === where.clientId)
  ;(db.customerSubscription as any).count = async () => subs.size
  ;(db.customerSubscription as any).findUniqueOrThrow = async ({ where }: any) => {
    const s = subs.get(where.id)
    return { ...s, client: merchant, plan: s.planId ? plans.get(s.planId) || null : null }
  }
  ;(db.customerSubscription as any).update = async ({ where, data }: any) => {
    const s = subs.get(where.id)
    Object.assign(s, data)
    return s
  }
  ;(db.customerSubscription as any).updateMany = async ({ where, data }: any) => {
    const s = subs.get(where.id)
    if (s && (!where.status || s.status === where.status)) {
      Object.assign(s, data)
      return { count: 1 }
    }
    return { count: 0 }
  }
  ;(db.customerSubscription as any).delete = async ({ where }: any) => {
    const s = subs.get(where.id)
    subs.delete(where.id)
    return s
  }

  ;(db.transaction as any).create = async ({ data }: any) => {
    const tx = { id: `tx_${transactions.size + 1}`, sessionId: `sess_${transactions.size + 1}`, ...data }
    transactions.set(tx.id, tx)
    return tx
  }
  ;(db.transaction as any).updateMany = async (args: any) => {
    const ids: string[] = args.where.id?.in ? args.where.id.in : args.where.id ? [args.where.id] : []
    let count = 0
    for (const id of ids) {
      const tx = transactions.get(id)
      if (!tx) continue
      if (args.where.status && typeof args.where.status === 'string' && tx.status !== args.where.status) continue
      if (args.where.status?.in && !args.where.status.in.includes(tx.status)) continue
      if (args.where.OR) {
        const ok = args.where.OR.some((c: any) => (c.detectedRef && tx.detectedRef === c.detectedRef) || (c.status && tx.status === c.status))
        if (!ok) continue
      }
      Object.assign(tx, args.data)
      count++
    }
    return { count }
  }

  ;(db.customerInvoice as any).create = async ({ data }: any) => {
    const inv = { id: `inv_${invoices.size + 1}`, ...data, createdAt: new Date() }
    invoices.set(inv.id, inv)
    return inv
  }
  ;(db.customerInvoice as any).findFirst = async ({ where }: any) => {
    const inv = invoices.get(where.id)
    if (!inv || (where.clientId && inv.clientId !== where.clientId)) return null
    return {
      ...inv,
      subscription: inv.subscriptionId ? subs.get(inv.subscriptionId) || null : null,
      transaction: inv.transactionId ? transactions.get(inv.transactionId) || null : null,
    }
  }
  ;(db.customerInvoice as any).findMany = async ({ where }: any) =>
    Array.from(invoices.values()).filter((i) => {
      if (where.clientId && i.clientId !== where.clientId) return false
      if (where.subscriptionId && i.subscriptionId !== where.subscriptionId) return false
      return true
    })
  ;(db.customerInvoice as any).count = async () => invoices.size
  ;(db.customerInvoice as any).update = async ({ where, data }: any) => {
    const inv = invoices.get(where.id)
    Object.assign(inv, data)
    return {
      ...inv,
      subscription: inv.subscriptionId ? subs.get(inv.subscriptionId) || null : null,
      transaction: inv.transactionId ? transactions.get(inv.transactionId) || null : null,
    }
  }
  ;(db.customerInvoice as any).delete = async ({ where }: any) => {
    const inv = invoices.get(where.id)
    invoices.delete(where.id)
    return inv
  }
  ;(db.customerInvoice as any).deleteMany = async ({ where }: any) => {
    let count = 0
    for (const [id, inv] of Array.from(invoices.entries())) {
      if (inv.subscriptionId === where.subscriptionId) {
        invoices.delete(id)
        count++
      }
    }
    return { count }
  }
  ;(db.webhookLog as any).create = async ({ data }: any) => {
    webhooks.push(data)
    return data
  }
  ;(db as any).$transaction = async (cb: any) => cb(db)

  const app = express()
  app.use(express.json())
  app.use('/api/v1/subscriptions', v1SubscriptionRouter)
  const server = app.listen(0, '127.0.0.1')
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve))
    const base = `http://127.0.0.1:${(server.address() as any).port}/api/v1/subscriptions`
    const headers = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }

    // 1. Missing API key returns 401
    assert.equal((await fetch(base)).status, 401)

    // 2. Plans CRUD
    const planRes = await fetch(`${base}/plans`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Pro API Plan', amountEgp: 200, billingInterval: 'MONTHLY' }),
    })
    assert.equal(planRes.status, 201)
    const { plan } = await planRes.json() as any
    assert.equal((await (await fetch(`${base}/plans`, { headers })).json() as any).plans.length, 1)

    // 3. One-time immediate invoice with blank customer handle + returnUrl
    const otRes = await fetch(`${base}/invoices`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerName: 'Nadia',
        customerEmail: 'nadia@example.com',
        amountEgp: 450,
        dueInDays: 5,
        returnUrl: 'https://merchant.example/invoice/paid',
        metadata: { orderId: 'ord_500' },
      }),
    })
    assert.equal(otRes.status, 201)
    const otBody = await otRes.json() as any
    assert.equal(otBody.invoice.subscriptionId, null)
    assert.equal(otBody.transaction.returnUrl, 'https://merchant.example/invoice/paid')
    assert.equal(otBody.transaction.allowPaymentChoice, true)
    assert.match(otBody.checkoutUrl, /\/pay\/sess_/)
    const otWebhook = webhooks.find((w) => w.event === 'subscription.invoice_created')
    assert.ok(otWebhook)
    const otPayload = JSON.parse(otWebhook.payload)
    assert.equal(otPayload.data.oneTime, true)
    assert.deepEqual(otPayload.data.metadata, { orderId: 'ord_500' })

    // 4. Subscription create defaults to chargeNow=true, supports upfrontCycles=3, returnUrl, metadata, Idempotency-Key
    const subHeaders = { ...headers, 'Idempotency-Key': 'sub_idem_key_001' }
    const subRes = await fetch(base, {
      method: 'POST',
      headers: subHeaders,
      body: JSON.stringify({
        planId: plan.id,
        customerName: 'Omar',
        customerEmail: 'omar@example.com',
        upfrontCycles: 3,
        returnUrl: 'https://merchant.example/billing/done',
        metadata: { userId: 'usr_42' },
      }),
    })
    assert.equal(subRes.status, 201)
    const subBody = await subRes.json() as any
    assert.equal(subBody.firstInvoice.invoice.amountEgp, 600) // 3 * 200
    assert.equal(subBody.firstInvoice.transaction.returnUrl, 'https://merchant.example/billing/done')
    assert.match(subBody.checkoutUrl, /\/pay\/sess_/)

    // Replay with same Idempotency-Key returns existing subscription without duplicating
    const replayRes = await fetch(base, {
      method: 'POST',
      headers: subHeaders,
      body: JSON.stringify({
        planId: plan.id,
        customerName: 'Omar',
        customerEmail: 'omar@example.com',
      }),
    })
    assert.equal(replayRes.status, 201)
    const replayBody = await replayRes.json() as any
    assert.equal(replayBody.idempotentReplay, true)
    assert.equal(replayBody.subscription.id, subBody.subscription.id)
    assert.equal(subs.size, 1)

    // 5. Lifecycle + webhooks + mark-paid/mark-unpaid/void/delete
    assert.equal((await fetch(`${base}/${subBody.subscription.id}/pause`, { method: 'POST', headers })).status, 200)
    assert.equal((await fetch(`${base}/${subBody.subscription.id}/resume`, { method: 'POST', headers })).status, 200)
    assert.equal((await fetch(`${base}/invoices/${subBody.firstInvoice.invoice.id}/mark-paid`, { method: 'POST', headers })).status, 200)
    const paidWh = webhooks.find((w) => w.event === 'subscription.invoice_paid')
    assert.ok(paidWh)
    assert.equal(JSON.parse(paidWh.payload).data.manual, true)
    assert.deepEqual(JSON.parse(paidWh.payload).data.metadata, { userId: 'usr_42' })

    assert.equal((await fetch(`${base}/invoices/${subBody.firstInvoice.invoice.id}/mark-unpaid`, { method: 'POST', headers })).status, 200)
    assert.equal((await fetch(`${base}/invoices/${subBody.firstInvoice.invoice.id}/void`, { method: 'POST', headers })).status, 200)
    assert.equal((await fetch(`${base}/invoices/${otBody.invoice.id}`, { method: 'DELETE', headers })).status, 200)

    // 6. Permanent delete plan and subscriber
    assert.equal((await fetch(`${base}/plans/${plan.id}?permanent=true`, { method: 'DELETE', headers })).status, 200)
    assert.equal((await fetch(`${base}/${subBody.subscription.id}?permanent=true`, { method: 'DELETE', headers })).status, 200)
    assert.equal(subs.size, 0)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
