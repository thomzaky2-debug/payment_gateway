import test from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateNextBillingDate,
  createCustomerSubscriptionPlan,
  createCustomerSubscription,
  generateInvoiceForSubscription,
  sendInvoiceReminder,
  processScheduledInvoices,
  processUpcomingInvoiceReminders,
  processOverdueInvoices,
  processPlatformSubscriptionRenewals,
  getSubscriptionStats,
} from './subscriptionService.js'
import { db } from '../db.js'
import { runSubscriptionSchedulerCycle } from '../workers/subscriptionSchedulerWorker.js'

test('calculateNextBillingDate computes correct dates for all intervals', () => {
  const base = new Date('2026-05-10T12:00:00Z')

  const daily = calculateNextBillingDate(base, 'DAILY')
  assert.equal(daily.toISOString().slice(0, 10), '2026-05-11')

  const weekly = calculateNextBillingDate(base, 'WEEKLY')
  assert.equal(weekly.toISOString().slice(0, 10), '2026-05-17')

  const monthly = calculateNextBillingDate(base, 'MONTHLY')
  assert.equal(monthly.getMonth(), 5) // June (0-indexed 5)

  const yearly = calculateNextBillingDate(base, 'YEARLY')
  assert.equal(yearly.getFullYear(), 2027)

  const custom = calculateNextBillingDate(base, 'CUSTOM_DAYS', 14)
  assert.equal(custom.toISOString().slice(0, 10), '2026-05-24')
})

test('subscription plans and customer subscriptions validate inputs and generate invoices', async () => {
  const clientId = `cl_test_${Date.now()}`
  const plans: any[] = []
  const subs: any[] = []
  const invoices: any[] = []
  const transactions: any[] = []
  const webhooks: any[] = []

  const origClientFindUnique = (db.client as any).findUniqueOrThrow
  ;(db.client as any).findUniqueOrThrow = async () => ({
    id: clientId,
    businessName: 'Acme SaaS',
    instapayHandle: 'acme@instapay',
    instapayPaymentUrl: 'https://ipn.eg/S/acme/instapay/TOKEN123',
    webhookUrl: 'https://acme.example/webhook',
  })

  const origPlanCreate = (db.customerSubscriptionPlan as any).create
  ;(db.customerSubscriptionPlan as any).create = async ({ data }: any) => {
    const plan = { id: `plan_${Date.now()}`, ...data }
    plans.push(plan)
    return plan
  }

  const origPlanFindFirst = (db.customerSubscriptionPlan as any).findFirst
  ;(db.customerSubscriptionPlan as any).findFirst = async ({ where }: any) => {
    return plans.find((p) => p.id === where.id) || null
  }

  const origSubCreate = (db.customerSubscription as any).create
  ;(db.customerSubscription as any).create = async ({ data }: any) => {
    const sub = { id: `sub_${Date.now()}`, invoices: [], ...data }
    subs.push(sub)
    return sub
  }

  const origSubFindUnique = (db.customerSubscription as any).findUniqueOrThrow
  ;(db.customerSubscription as any).findUniqueOrThrow = async ({ where }: any) => {
    const sub = subs.find((s) => s.id === where.id)
    if (!sub) throw new Error('Subscription not found')
    return {
      ...sub,
      client: {
        id: clientId,
        businessName: 'Acme SaaS',
        instapayHandle: 'acme@instapay',
        instapayPaymentUrl: '  https://ipn.eg/S/acme/instapay/TOKEN123  ',
        webhookUrl: 'https://acme.example/webhook',
      },
      plan: plans.find((p) => p.id === sub.planId) || null,
    }
  }

  const origSubUpdate = (db.customerSubscription as any).update
  ;(db.customerSubscription as any).update = async ({ where, data }: any) => {
    const sub = subs.find((s) => s.id === where.id)
    if (sub) Object.assign(sub, data)
    return sub
  }

  const origTxCreate = (db.transaction as any).create
  ;(db.transaction as any).create = async ({ data }: any) => {
    const tx = { id: `tx_${Date.now()}`, sessionId: `sess_${Date.now()}`, ...data }
    transactions.push(tx)
    return tx
  }

  const origInvCreate = (db.customerInvoice as any).create
  ;(db.customerInvoice as any).create = async ({ data }: any) => {
    const inv = { id: `inv_${Date.now()}`, ...data }
    invoices.push(inv)
    return inv
  }

  const origWebhookCreate = (db.webhookLog as any).create
  ;(db.webhookLog as any).create = async ({ data }: any) => {
    webhooks.push(data)
    return data
  }

  const origTransaction = db.$transaction
  ;(db as any).$transaction = async (cb: any) => cb(db)

  try {
    // 1. Create a subscription plan
    const plan = await createCustomerSubscriptionPlan(clientId, {
      name: 'Pro Membership',
      description: 'Monthly gym & fitness pass',
      amountEgp: 350.0,
      billingInterval: 'MONTHLY',
    })
    assert.equal(plan.name, 'Pro Membership')
    assert.equal(plan.amountEgp, 350.0)
    assert.equal(plan.amountCents, 35000)

    // 2. Reject invalid plan amounts
    await assert.rejects(
      createCustomerSubscriptionPlan(clientId, { name: 'Bad', amountEgp: -10 }),
      /positive number/
    )

    // 3. Create a customer subscription linked to the plan
    const { subscription } = await createCustomerSubscription(clientId, {
      customerName: 'Kareem Ahmed',
      customerEmail: 'kareem@example.com',
      senderHandle: 'kareem@instapay',
      planId: plan.id,
    })
    assert.equal(subscription.customerName, 'Kareem Ahmed')
    assert.equal(subscription.amountEgp, 350.0)
    assert.equal(subscription.status, 'ACTIVE')
    assert.ok(subscription.nextBillingAt instanceof Date)

    // 4. Generate invoice for this subscription
    const { invoice, transaction, checkoutUrl } = await generateInvoiceForSubscription(subscription.id)
    assert.ok(invoice.invoiceNumber.startsWith('INV-'))
    assert.equal(invoice.amountEgp, 350.0)
    assert.equal(invoice.status, 'PENDING')
    assert.equal(transaction.amountEgp, 350.0)
    assert.equal(transaction.deepLinkUrl, 'https://ipn.eg/S/acme/instapay/TOKEN123')
    assert.match(checkoutUrl, /\/pay\/sess_/)

    // 5. Verify webhook outbox was enqueued with subscription.invoice_created
    const createdWebhook = webhooks.find((w) => w.event === 'subscription.invoice_created')
    assert.ok(createdWebhook, 'Invoice created webhook must be enqueued')
    const payload = JSON.parse(createdWebhook.payload)
    assert.equal(payload.event, 'subscription.invoice_created')
    assert.equal(payload.data.customerEmail, 'kareem@example.com')
    assert.equal(payload.data.amountEgp, 350.0)
  } finally {
    ;(db.client as any).findUniqueOrThrow = origClientFindUnique
    ;(db.customerSubscriptionPlan as any).create = origPlanCreate
    ;(db.customerSubscriptionPlan as any).findFirst = origPlanFindFirst
    ;(db.customerSubscription as any).create = origSubCreate
    ;(db.customerSubscription as any).findUniqueOrThrow = origSubFindUnique
    ;(db.customerSubscription as any).update = origSubUpdate
    ;(db.transaction as any).create = origTxCreate
    ;(db.customerInvoice as any).create = origInvCreate
    ;(db.webhookLog as any).create = origWebhookCreate
    ;(db as any).$transaction = origTransaction
  }
})

test('scheduler transitions overdue invoices and sends reminders', async () => {
  const now = new Date('2026-11-09T12:00:00Z')
  const invoices: any[] = [
    {
      id: 'inv_overdue',
      invoiceNumber: 'INV-OVERDUE-1',
      clientId: 'cl_1',
      subscriptionId: 'sub_1',
      status: 'PENDING',
      amountEgp: 200,
      customerEmail: 'overdue@test.com',
      dueDate: new Date('2026-11-08T12:00:00Z'), // Past due
      client: { id: 'cl_1', webhookUrl: 'https://merchant.example/webhook' },
    },
    {
      id: 'inv_due_soon',
      invoiceNumber: 'INV-DUE-SOON-1',
      clientId: 'cl_1',
      subscriptionId: 'sub_2',
      status: 'PENDING',
      amountEgp: 150,
      customerName: 'Soon User',
      customerEmail: 'soon@test.com',
      dueDate: new Date('2026-11-10T12:00:00Z'), // Due in 24h
      reminderSentAt: null,
      subscription: { reminderDaysBefore: 2 },
      client: { id: 'cl_1', businessName: 'Test Biz', webhookUrl: 'https://merchant.example/webhook' },
    },
  ]
  const subs: any[] = [
    { id: 'sub_1', clientId: 'cl_1', status: 'ACTIVE' },
    { id: 'sub_2', clientId: 'cl_1', status: 'ACTIVE' },
  ]
  const webhooks: any[] = []

  const origInvFindMany = (db.customerInvoice as any).findMany
  ;(db.customerInvoice as any).findMany = async ({ where }: any) => {
    return invoices.filter((inv) => {
      if (where.status && inv.status !== where.status) return false
      if (where.dueDate?.lt && inv.dueDate >= where.dueDate.lt) return false
      if (where.dueDate?.gt && inv.dueDate <= where.dueDate.gt) return false
      if (where.reminderSentAt === null && inv.reminderSentAt !== null) return false
      return true
    })
  }

  const origInvFindUnique = (db.customerInvoice as any).findUnique
  ;(db.customerInvoice as any).findUnique = async ({ where }: any) => {
    return invoices.find((i) => i.id === where.id) || null
  }

  const origInvUpdate = (db.customerInvoice as any).update
  ;(db.customerInvoice as any).update = async ({ where, data }: any) => {
    const inv = invoices.find((i) => i.id === where.id)
    if (inv) Object.assign(inv, data)
    return inv
  }

  const origInvUpdateMany = db.customerInvoice.updateMany
  ;(db.customerInvoice as any).updateMany = async ({ where, data }: any) => {
    const inv = invoices.find(i => i.id === where.id && i.clientId === where.clientId &&
      i.status === where.status && i.dueDate < where.dueDate.lt)
    if (inv) Object.assign(inv, data)
    return { count: inv ? 1 : 0 }
  }

  const origSubUpdate = db.customerSubscription.updateMany
  ;(db.customerSubscription as any).updateMany = async ({ where, data }: any) => {
    const sub = subs.find(s => s.id === where.id && s.clientId === where.clientId && s.status === where.status)
    if (sub) Object.assign(sub, data)
    return { count: sub ? 1 : 0 }
  }

  const origWebhookCreate = (db.webhookLog as any).create
  ;(db.webhookLog as any).create = async ({ data }: any) => {
    webhooks.push(data)
    return data
  }

  const origTransaction = db.$transaction
  ;(db as any).$transaction = async (cb: any) => cb(db)

  try {
    // 1. Process overdue invoices
    const overdueCount = await processOverdueInvoices(now)
    assert.equal(overdueCount, 1)
    const overdueInv = invoices.find((i) => i.id === 'inv_overdue')
    assert.equal(overdueInv.status, 'OVERDUE')
    const overdueSub = subs.find((s) => s.id === 'sub_1')
    assert.equal(overdueSub.status, 'PAST_DUE')

    // Verify overdue webhook was enqueued
    const overdueWebhook = webhooks.find((w) => w.event === 'subscription.past_due')
    assert.ok(overdueWebhook)

    // Simulate payment committing after the scheduler read its candidate.
    const findCandidates = db.customerInvoice.findMany
    overdueInv.status = 'PAID'
    ;(db.customerInvoice as any).findMany = async () => [{ ...overdueInv, status: 'PENDING' }]
    assert.equal(await processOverdueInvoices(now), 0)
    assert.equal(overdueInv.status, 'PAID')
    assert.equal(webhooks.filter(w => w.event === 'subscription.past_due').length, 1)
    ;(db.customerInvoice as any).findMany = findCandidates

    // 2. Process upcoming reminders
    const remindersSent = await processUpcomingInvoiceReminders(now)
    assert.equal(remindersSent, 1)
    const dueSoonInv = invoices.find((i) => i.id === 'inv_due_soon')
    assert.ok(dueSoonInv.reminderSentAt instanceof Date)

    // Verify reminder webhook was enqueued
    const reminderWebhook = webhooks.find((w) => w.event === 'subscription.invoice_reminder')
    assert.ok(reminderWebhook)
  } finally {
    ;(db.customerInvoice as any).findMany = origInvFindMany
    ;(db.customerInvoice as any).findUnique = origInvFindUnique
    ;(db.customerInvoice as any).update = origInvUpdate
    ;(db.customerInvoice as any).updateMany = origInvUpdateMany
    ;(db.customerSubscription as any).updateMany = origSubUpdate
    ;(db.webhookLog as any).create = origWebhookCreate
    ;(db as any).$transaction = origTransaction
  }
})


test('manual scheduler queries use the merchant scope and background queries cover all merchants', async () => {
  const subscriptions = db.customerSubscription as any
  const invoices = db.customerInvoice as any
  const merchants = db.client as any
  const original = [subscriptions.findMany, invoices.findMany, merchants.findMany]
  const scopes: Array<string | undefined> = []
  const recordScope = (key: string) => async ({ where }: any) => {
    scopes.push(where[key])
    return []
  }

  try {
    subscriptions.findMany = recordScope('clientId')
    invoices.findMany = recordScope('clientId')
    merchants.findMany = recordScope('id')
    await runSubscriptionSchedulerCycle(new Date(), 'merchant-a')
    assert.deepEqual(scopes, Array(4).fill('merchant-a'))
    scopes.length = 0
    await runSubscriptionSchedulerCycle()
    assert.deepEqual(scopes, Array(4).fill(undefined))
  } finally {
    ;[subscriptions.findMany, invoices.findMany, merchants.findMany] = original
  }
})

test('subscriptions support CUSTOMER_CHOICE, VODAFONE_CASH, and reject Vodafone Cash without merchant wallet', async () => {
  const clientWithWallet = {
    id: 'cl_vf_sub',
    businessName: 'VF Shop',
    instapayHandle: 'vfshop@instapay',
    instapayPaymentUrl: 'https://ipn.eg/S/vfshop/instapay/TOK',
    vodafoneCashNumber: '01012345678',
    vodafoneCashPaymentUrl: null,
    webhookUrl: 'https://vfshop.example/webhook',
  }
  const clientWithoutWallet = {
    ...clientWithWallet,
    id: 'cl_no_vf',
    vodafoneCashNumber: null,
  }
  let currentClient: any = clientWithWallet
  const subs: any[] = []
  const createdTxs: any[] = []

  const orig = {
    clientFind: (db.client as any).findUniqueOrThrow,
    subCreate: (db.customerSubscription as any).create,
    subFind: (db.customerSubscription as any).findUniqueOrThrow,
    subUpdate: (db.customerSubscription as any).update,
    txCreate: (db.transaction as any).create,
    invCreate: (db.customerInvoice as any).create,
    whCreate: (db.webhookLog as any).create,
    transaction: db.$transaction,
  }

  ;(db.client as any).findUniqueOrThrow = async () => currentClient
  ;(db.customerSubscription as any).create = async ({ data }: any) => {
    const row = { id: `sub_${subs.length + 1}`, invoices: [], ...data }
    subs.push(row)
    return row
  }
  ;(db.customerSubscription as any).findUniqueOrThrow = async ({ where }: any) => {
    const row = subs.find((s) => s.id === where.id)
    return { ...row, client: currentClient, plan: null }
  }
  ;(db.customerSubscription as any).update = async ({ where, data }: any) => {
    const row = subs.find((s) => s.id === where.id)
    if (row) Object.assign(row, data)
    return row
  }
  ;(db.transaction as any).create = async ({ data }: any) => {
    const tx = { id: `tx_${createdTxs.length + 1}`, sessionId: `sess_vf_${createdTxs.length + 1}`, ...data }
    createdTxs.push(tx)
    return tx
  }
  ;(db.customerInvoice as any).create = async ({ data }: any) => ({ id: `inv_${createdTxs.length}`, ...data })
  ;(db.webhookLog as any).create = async ({ data }: any) => data
  ;(db as any).$transaction = async (cb: any) => cb(db)

  try {
    // 1. CUSTOMER_CHOICE produces allowPaymentChoice=true and non-fabricated checkout URL
    const choiceRes = await createCustomerSubscription(clientWithWallet.id, {
      customerName: 'Mona',
      customerEmail: 'mona@example.com',
      amountEgp: 400,
      paymentMethod: 'CUSTOMER_CHOICE',
      generateFirstInvoiceNow: true,
    })
    assert.equal((choiceRes.subscription.metadata as any)?.paymentMethod, 'CUSTOMER_CHOICE')
    assert.equal(createdTxs[0].allowPaymentChoice, true)
    assert.equal(createdTxs[0].paymentMethod, 'INSTAPAY')
    assert.doesNotMatch(choiceRes.firstInvoice!.checkoutUrl, /:\/\/checkout\./)
    assert.match(choiceRes.firstInvoice!.checkoutUrl, /\/pay\/sess_vf_1$/)

    // 2. VODAFONE_CASH keeps WhatsApp customerPhone separate from vodafoneCashWallet
    const vfRes = await createCustomerSubscription(clientWithWallet.id, {
      customerName: 'Tarek',
      customerEmail: 'tarek@example.com',
      customerPhone: '+20 120 111 2222',
      vodafoneCashWallet: '+20 109 876 5432',
      amountEgp: 600,
      paymentMethod: 'VODAFONE_CASH',
      generateFirstInvoiceNow: true,
    })
    assert.equal((vfRes.subscription.metadata as any)?.paymentMethod, 'VODAFONE_CASH')
    assert.equal((vfRes.subscription.metadata as any)?.vodafoneCashWallet, '01098765432')
    assert.equal(vfRes.subscription.customerPhone, '+20 120 111 2222')
    assert.equal(createdTxs[1].paymentMethod, 'VODAFONE_CASH')
    assert.equal(createdTxs[1].allowPaymentChoice, false)
    assert.equal(createdTxs[1].senderHandle, '01098765432')
    assert.equal(createdTxs[1].recipientHandle, '01012345678')

    // 3. VODAFONE_CASH with WhatsApp phone but NO vodafoneCashWallet stays Vodafone-Cash-only pending@vodafone
    const vfPendingRes = await createCustomerSubscription(clientWithWallet.id, {
      customerName: 'Huda',
      customerEmail: 'huda@example.com',
      customerPhone: '+20 120 333 4444',
      amountEgp: 250,
      paymentMethod: 'VODAFONE_CASH',
      generateFirstInvoiceNow: true,
    })
    assert.equal((vfPendingRes.subscription.metadata as any)?.vodafoneCashWallet, null)
    assert.equal(vfPendingRes.subscription.customerPhone, '+20 120 333 4444')
    assert.equal(createdTxs[2].paymentMethod, 'VODAFONE_CASH')
    assert.equal(createdTxs[2].allowPaymentChoice, false)
    assert.equal(createdTxs[2].senderHandle, 'pending@vodafone')
    assert.equal(createdTxs[2].paymentMethodSelectedAt, null)
    assert.equal(createdTxs[2].recipientHandle, '01012345678')

    // 4. Merchant with ONLY Vodafone Cash configured rejects INSTAPAY and CUSTOMER_CHOICE, defaults to VODAFONE_CASH
    currentClient = {
      ...clientWithWallet,
      id: 'cl_vf_only',
      instapayHandle: 'pending_vf@instapay',
      instapayPaymentUrl: null,
    }
    await assert.rejects(
      createCustomerSubscription('cl_vf_only', {
        customerName: 'IP Reject',
        customerEmail: 'ip@example.com',
        amountEgp: 100,
        paymentMethod: 'INSTAPAY',
      }),
      /InstaPay/
    )
    await assert.rejects(
      createCustomerSubscription('cl_vf_only', {
        customerName: 'Choice Reject',
        customerEmail: 'ch@example.com',
        amountEgp: 100,
        paymentMethod: 'CUSTOMER_CHOICE',
      }),
      /both InstaPay and Vodafone Cash/
    )
    const vfOnlyDefault = await createCustomerSubscription('cl_vf_only', {
      customerName: 'VF Default',
      customerEmail: 'vfd@example.com',
      amountEgp: 180,
      generateFirstInvoiceNow: true,
    })
    assert.equal((vfOnlyDefault.subscription.metadata as any)?.paymentMethod, 'VODAFONE_CASH')
    assert.equal(createdTxs[3].paymentMethod, 'VODAFONE_CASH')
    assert.equal(createdTxs[3].senderHandle, 'pending@vodafone')

    // 5. Merchant with ONLY InstaPay configured rejects VODAFONE_CASH and CUSTOMER_CHOICE
    currentClient = clientWithoutWallet
    await assert.rejects(
      createCustomerSubscription(clientWithoutWallet.id, {
        customerName: 'No Wallet',
        customerEmail: 'nw@example.com',
        amountEgp: 100,
        paymentMethod: 'VODAFONE_CASH',
      }),
      /Vodafone Cash wallet/
    )
    await assert.rejects(
      createCustomerSubscription(clientWithoutWallet.id, {
        customerName: 'No Choice',
        customerEmail: 'nc@example.com',
        amountEgp: 100,
        paymentMethod: 'CUSTOMER_CHOICE',
      }),
      /both InstaPay and Vodafone Cash/
    )
  } finally {
    ;(db.client as any).findUniqueOrThrow = orig.clientFind
    ;(db.customerSubscription as any).create = orig.subCreate
    ;(db.customerSubscription as any).findUniqueOrThrow = orig.subFind
    ;(db.customerSubscription as any).update = orig.subUpdate
    ;(db.transaction as any).create = orig.txCreate
    ;(db.customerInvoice as any).create = orig.invCreate
    ;(db.webhookLog as any).create = orig.whCreate
    ;(db as any).$transaction = orig.transaction
  }
})

test('getSubscriptionStats computes collection metrics and 7-day forecast; overdue reminders use live checkout URL', async () => {
  const savedClientUrl = process.env.CLIENT_URL
  const savedSubdomainUrl = process.env.CHECKOUT_SUBDOMAIN_URL
  process.env.CLIENT_URL = 'https://nilepay.example.test'
  delete process.env.CHECKOUT_SUBDOMAIN_URL

  const orig = {
    subCount: (db.customerSubscription as any).count,
    subFindMany: (db.customerSubscription as any).findMany,
    planCount: (db.customerSubscriptionPlan as any).count,
    invAgg: (db.customerInvoice as any).aggregate,
    invCount: (db.customerInvoice as any).count,
    invFindUnique: (db.customerInvoice as any).findUnique,
    invUpdate: (db.customerInvoice as any).update,
    whCreate: (db.webhookLog as any).create,
  }

  try {
    ;(db.customerSubscription as any).count = async ({ where }: any) => {
      if (where.status === 'ACTIVE') return 2
      if (where.status === 'PAUSED') return 1
      if (where.status === 'PAST_DUE') return 1
      return 0
    }
    ;(db.customerSubscriptionPlan as any).count = async () => 3
    ;(db.customerInvoice as any).aggregate = async ({ where }: any) => {
      if (where.status === 'PENDING') return { _sum: { amountEgp: 300 }, _count: { _all: 1 } }
      return { _sum: { amountEgp: 900 }, _count: { _all: 2 } }
    }
    ;(db.customerInvoice as any).count = async () => 1 // overdue
    const inThreeDays = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
    const inTwentyDays = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000)
    ;(db.customerSubscription as any).findMany = async () => [
      { amountEgp: 500, billingInterval: 'MONTHLY', intervalDays: 30, nextBillingAt: inThreeDays },
      { amountEgp: 400, billingInterval: 'MONTHLY', intervalDays: 30, nextBillingAt: inTwentyDays },
    ]

    const stats = await getSubscriptionStats('cl_stats')
    assert.equal(stats.activeSubscribers, 2)
    assert.equal(stats.pausedSubscribers, 1)
    assert.equal(stats.pastDueSubscribers, 1)
    assert.equal(stats.paidInvoicesCount, 2)
    assert.equal(stats.collectedTotalEgp, 900)
    assert.equal(stats.collectionRatePercent, 50) // 2 / (2 + 1 + 1)
    assert.equal(stats.upcoming7DaysCount, 1)
    assert.equal(stats.upcoming7DaysTotalEgp, 500)
    assert.equal(stats.monthlyRecurringRevenueEgp, 900)

    // Overdue reminder works and updates reminderSentAt
    let updatedReminder: Date | null = null
    ;(db.customerInvoice as any).findUnique = async () => ({
      id: 'inv_ov',
      invoiceNumber: 'INV-OV-1',
      clientId: 'cl_stats',
      subscriptionId: 'sub_ov',
      status: 'OVERDUE',
      amountEgp: 250,
      customerName: 'Late Client',
      customerEmail: 'late@example.test',
      dueDate: new Date('2026-12-20T00:00:00Z'),
      sessionId: 'sess_live_ov',
      checkoutUrl: 'https://checkout.stale.example/pay/sess_live_ov',
      client: { id: 'cl_stats', businessName: 'Stats Shop', webhookUrl: 'https://stats.example/wh' },
      subscription: null,
    })
    ;(db.customerInvoice as any).update = async ({ data }: any) => {
      updatedReminder = data.reminderSentAt
      return {}
    }
    ;(db.webhookLog as any).create = async ({ data }: any) => data

    const sent = await sendInvoiceReminder('inv_ov')
    assert.equal(sent, true)
    assert.ok(updatedReminder instanceof Date)
  } finally {
    ;(db.customerSubscription as any).count = orig.subCount
    ;(db.customerSubscription as any).findMany = orig.subFindMany
    ;(db.customerSubscriptionPlan as any).count = orig.planCount
    ;(db.customerInvoice as any).aggregate = orig.invAgg
    ;(db.customerInvoice as any).count = orig.invCount
    ;(db.customerInvoice as any).findUnique = orig.invFindUnique
    ;(db.customerInvoice as any).update = orig.invUpdate
    ;(db.webhookLog as any).create = orig.whCreate
    if (savedClientUrl === undefined) delete process.env.CLIENT_URL; else process.env.CLIENT_URL = savedClientUrl
    if (savedSubdomainUrl === undefined) delete process.env.CHECKOUT_SUBDOMAIN_URL; else process.env.CHECKOUT_SUBDOMAIN_URL = savedSubdomainUrl
  }
})

test('subscription routes support edit, on-demand invoice, mark-paid/unpaid, delete, reactivate, and bulk actions', async (t) => {
  const express = (await import('express')).default
  const { subscriptionRouter } = await import('../routes/subscriptionRoutes.js')
  process.env.TOKEN_PEPPER = process.env.TOKEN_PEPPER || 'test-sub-routes-pepper-at-least-32-chars'

  const orig = {
    authFind: (db.authSession as any).findUnique,
    authUpdateMany: (db.authSession as any).updateMany,
    clientFind: (db.client as any).findUnique,
    clientFindThrow: (db.client as any).findUniqueOrThrow,
    subFindFirst: (db.customerSubscription as any).findFirst,
    subFindMany: (db.customerSubscription as any).findMany,
    subFindThrow: (db.customerSubscription as any).findUniqueOrThrow,
    subUpdate: (db.customerSubscription as any).update,
    subUpdateMany: (db.customerSubscription as any).updateMany,
    subDelete: (db.customerSubscription as any).delete,
    subDeleteMany: (db.customerSubscription as any).deleteMany,
    planFindFirst: (db.customerSubscriptionPlan as any).findFirst,
    planDelete: (db.customerSubscriptionPlan as any).delete,
    invFindFirst: (db.customerInvoice as any).findFirst,
    invFindMany: (db.customerInvoice as any).findMany,
    invCreate: (db.customerInvoice as any).create,
    invUpdate: (db.customerInvoice as any).update,
    invDelete: (db.customerInvoice as any).delete,
    invDeleteMany: (db.customerInvoice as any).deleteMany,
    txCreate: (db.transaction as any).create,
    txUpdateMany: (db.transaction as any).updateMany,
    whCreate: (db.webhookLog as any).create,
    transaction: db.$transaction,
  }
  t.after(() => {
    ;(db.authSession as any).findUnique = orig.authFind
    ;(db.authSession as any).updateMany = orig.authUpdateMany
    ;(db.client as any).findUnique = orig.clientFind
    ;(db.client as any).findUniqueOrThrow = orig.clientFindThrow
    ;(db.customerSubscription as any).findFirst = orig.subFindFirst
    ;(db.customerSubscription as any).findMany = orig.subFindMany
    ;(db.customerSubscription as any).findUniqueOrThrow = orig.subFindThrow
    ;(db.customerSubscription as any).update = orig.subUpdate
    ;(db.customerSubscription as any).updateMany = orig.subUpdateMany
    ;(db.customerSubscription as any).delete = orig.subDelete
    ;(db.customerSubscription as any).deleteMany = orig.subDeleteMany
    ;(db.customerSubscriptionPlan as any).findFirst = orig.planFindFirst
    ;(db.customerSubscriptionPlan as any).delete = orig.planDelete
    ;(db.customerInvoice as any).findFirst = orig.invFindFirst
    ;(db.customerInvoice as any).findMany = orig.invFindMany
    ;(db.customerInvoice as any).create = orig.invCreate
    ;(db.customerInvoice as any).update = orig.invUpdate
    ;(db.customerInvoice as any).delete = orig.invDelete
    ;(db.customerInvoice as any).deleteMany = orig.invDeleteMany
    ;(db.transaction as any).create = orig.txCreate
    ;(db.transaction as any).updateMany = orig.txUpdateMany
    ;(db.webhookLog as any).create = orig.whCreate
    ;(db as any).$transaction = orig.transaction
  })

  const merchant = {
    id: 'merchant_adv',
    businessName: 'Adv Shop',
    approvalStatus: 'APPROVED',
    isActive: true,
    subscriptionPlan: 'PRO',
    isFreeTrial: false,
    instapayHandle: 'adv@instapay',
    vodafoneCashNumber: '01012345678',
    vodafoneCashPaymentUrl: null,
    webhookUrl: 'https://adv.example/webhook',
  }
  const sub = {
    id: 'sub_adv_1',
    clientId: merchant.id,
    customerName: 'Original Name',
    customerEmail: 'orig@example.test',
    customerPhone: '01099998888',
    senderHandle: 'orig@instapay',
    amountEgp: 300,
    amountCents: 30000,
    billingInterval: 'MONTHLY',
    intervalDays: 30,
    reminderDaysBefore: 2,
    status: 'PAST_DUE',
    nextBillingAt: new Date('2026-12-30T00:00:00Z'),
    metadata: { paymentMethod: 'INSTAPAY' },
    plan: null,
    client: merchant,
  }
  const invoices = new Map<string, any>()
  const transactions = new Map<string, any>()
  const plans = new Map<string, any>([['plan_adv_1', { id: 'plan_adv_1', clientId: merchant.id, name: 'Plus' }]])
  const txUpdates: any[] = []
  const webhooks: any[] = []
  let subRestored = false
  let subDeleted = false

  ;(db.authSession as any).findUnique = async () => ({
    id: 'sess_adv', kind: 'MERCHANT', clientId: merchant.id,
    expiresAt: new Date(Date.now() + 60000), lastSeenAt: new Date(), revokedAt: null,
  })
  ;(db.authSession as any).updateMany = async () => ({ count: 1 })
  ;(db.client as any).findUnique = async () => merchant
  ;(db.client as any).findUniqueOrThrow = async () => merchant
  ;(db.customerSubscription as any).findFirst = async ({ where }: any) => where.id === sub.id && !subDeleted ? sub : null
  ;(db.customerSubscription as any).findMany = async ({ where }: any) => {
    if (subDeleted) return []
    if (where.id?.in && !where.id.in.includes(sub.id)) return []
    const latest = Array.from(invoices.values()).filter((i) => i.subscriptionId === sub.id).at(-1)
    return [{ ...sub, invoices: latest ? [latest] : [] }]
  }
  ;(db.customerSubscription as any).findUniqueOrThrow = async () => sub
  ;(db.customerSubscription as any).update = async ({ data }: any) => Object.assign(sub, data)
  ;(db.customerSubscription as any).updateMany = async ({ data }: any) => {
    if (data.status === 'ACTIVE') subRestored = true
    Object.assign(sub, data)
    return { count: 1 }
  }
  ;(db.customerSubscription as any).delete = async () => { subDeleted = true; return sub }
  ;(db.customerSubscription as any).deleteMany = async () => { subDeleted = true; return { count: 1 } }
  ;(db.customerSubscriptionPlan as any).findFirst = async ({ where }: any) => plans.get(where.id) || null
  ;(db.customerSubscriptionPlan as any).delete = async ({ where }: any) => {
    const p = plans.get(where.id)
    plans.delete(where.id)
    return p
  }
  ;(db.transaction as any).create = async ({ data }: any) => {
    const tx = { id: `tx_adv_${transactions.size + 1}`, sessionId: `sess_adv_${transactions.size + 1}`, ...data }
    transactions.set(tx.id, tx)
    return tx
  }
  ;(db.transaction as any).updateMany = async (args: any) => {
    txUpdates.push(args)
    let count = 0
    const ids: string[] = args.where.id?.in ? args.where.id.in : args.where.id ? [args.where.id] : []
    for (const id of ids) {
      const tx = transactions.get(id)
      if (!tx) continue
      if (args.where.status && typeof args.where.status === 'string' && tx.status !== args.where.status) continue
      if (args.where.status?.in && !args.where.status.in.includes(tx.status)) continue
      if (args.where.OR) {
        const matched = args.where.OR.some((cond: any) =>
          (cond.detectedRef && tx.detectedRef === cond.detectedRef) ||
          (cond.status && tx.status === cond.status)
        )
        if (!matched) continue
      }
      Object.assign(tx, args.data)
      count++
    }
    return { count }
  }
  ;(db.customerInvoice as any).create = async ({ data }: any) => {
    const inv = { id: `inv_adv_${invoices.size + 1}`, ...data }
    invoices.set(inv.id, inv)
    return inv
  }
  ;(db.customerInvoice as any).findFirst = async ({ where }: any) => invoices.get(where.id) || null
  ;(db.customerInvoice as any).findMany = async ({ where }: any) => {
    return Array.from(invoices.values()).filter((inv) => {
      if (where.id?.in && !where.id.in.includes(inv.id)) return false
      if (where.subscriptionId && inv.subscriptionId !== where.subscriptionId) return false
      if (where.subscriptionId?.in && !where.subscriptionId.in.includes(inv.subscriptionId)) return false
      return true
    })
  }
  ;(db.customerInvoice as any).update = async ({ where, data }: any) => {
    const inv = invoices.get(where.id)
    Object.assign(inv, data)
    return inv
  }
  ;(db.customerInvoice as any).delete = async ({ where }: any) => {
    const inv = invoices.get(where.id)
    invoices.delete(where.id)
    return inv
  }
  ;(db.customerInvoice as any).deleteMany = async ({ where }: any) => {
    let count = 0
    for (const [id, inv] of Array.from(invoices.entries())) {
      if (where.subscriptionId === inv.subscriptionId || (where.subscriptionId?.in && where.subscriptionId.in.includes(inv.subscriptionId))) {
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
  app.use('/api/subscriptions', subscriptionRouter)
  const server = app.listen(0, '127.0.0.1')
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve))
    const base = `http://127.0.0.1:${(server.address() as any).port}/api/subscriptions`
    const headers = { Authorization: 'Bearer ims_adv_token', 'Content-Type': 'application/json' }

    // 1. Edit subscriber (updating vodafoneCashWallet independently from WhatsApp customerPhone)
    const editRes = await fetch(`${base}/sub_adv_1`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        customerName: 'Updated Name',
        customerPhone: '+20 120 555 6666',
        vodafoneCashWallet: '+20 101 222 3333',
        amountEgp: 550,
        paymentMethod: 'VODAFONE_CASH',
        reminderDaysBefore: 5,
      }),
    })
    assert.equal(editRes.status, 200)
    assert.equal(sub.customerName, 'Updated Name')
    assert.equal(sub.customerPhone, '+20 120 555 6666')
    assert.equal(sub.amountEgp, 550)
    assert.equal(sub.reminderDaysBefore, 5)
    assert.equal((sub.metadata as any).paymentMethod, 'VODAFONE_CASH')
    assert.equal((sub.metadata as any).vodafoneCashWallet, '01012223333')

    // 2. Issue invoice on demand
    const invRes = await fetch(`${base}/sub_adv_1/invoice`, { method: 'POST', headers })
    assert.equal(invRes.status, 201)
    const invBody = await invRes.json() as any
    assert.equal(invBody.transaction.paymentMethod, 'VODAFONE_CASH')

    // 3. Mark paid restores PAST_DUE subscription, confirms pending tx, and emits subscription.invoice_paid (manual: true)
    const paidRes = await fetch(`${base}/invoices/${invBody.invoice.id}/mark-paid`, { method: 'POST', headers })
    assert.equal(paidRes.status, 200)
    assert.equal(invoices.get(invBody.invoice.id).status, 'PAID')
    assert.equal(subRestored, true)
    assert.equal(txUpdates.at(-1).data.status, 'CONFIRMED')
    const paidWebhook = webhooks.find((w) => w.event === 'subscription.invoice_paid')
    assert.ok(paidWebhook, 'dashboard mark-paid must enqueue subscription.invoice_paid webhook')
    assert.equal(JSON.parse(paidWebhook.payload).data.manual, true)

    // 4. Voiding a second pending invoice rejects its transaction
    const invRes2 = await fetch(`${base}/sub_adv_1/invoice`, { method: 'POST', headers })
    const invBody2 = await invRes2.json() as any
    const cancelRes = await fetch(`${base}/invoices/${invBody2.invoice.id}/cancel`, { method: 'POST', headers })
    assert.equal(cancelRes.status, 200)
    assert.equal(invoices.get(invBody2.invoice.id).status, 'CANCELLED')
    assert.equal(txUpdates.at(-1).data.status, 'REJECTED')

    // 5. Mark unpaid reverts manual PAID invoice + manual tx ref, without overwriting bank-detected refs
    const unpaidRes = await fetch(`${base}/invoices/${invBody.invoice.id}/mark-unpaid`, { method: 'POST', headers })
    assert.equal(unpaidRes.status, 200)
    assert.equal(invoices.get(invBody.invoice.id).status, 'PENDING')
    assert.equal(invoices.get(invBody.invoice.id).paidAt, null)
    assert.equal(transactions.get(invBody.transaction.id).status, 'PENDING')
    assert.equal(transactions.get(invBody.transaction.id).detectedRef, null)

    // Simulate a real bank-confirmed transaction: mark-unpaid must NOT wipe it
    invoices.get(invBody.invoice.id).status = 'PAID'
    transactions.get(invBody.transaction.id).status = 'CONFIRMED'
    transactions.get(invBody.transaction.id).detectedRef = 'IPN_REAL_BANK_REF_999'
    const unpaidBankRes = await fetch(`${base}/invoices/${invBody.invoice.id}/mark-unpaid`, { method: 'POST', headers })
    assert.equal(unpaidBankRes.status, 200)
    assert.equal(invoices.get(invBody.invoice.id).status, 'PENDING')
    assert.equal(transactions.get(invBody.transaction.id).status, 'CONFIRMED')
    assert.equal(transactions.get(invBody.transaction.id).detectedRef, 'IPN_REAL_BANK_REF_999')

    // 6. Bulk invoice mark-paid & delete invoice
    const bulkInvRes = await fetch(`${base}/invoices/bulk`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ids: [invBody.invoice.id, invBody2.invoice.id], action: 'MARK_PAID' }),
    })
    assert.equal(bulkInvRes.status, 200)
    assert.equal((await bulkInvRes.json() as any).affected, 2)
    assert.equal(invoices.get(invBody.invoice.id).status, 'PAID')
    assert.equal(invoices.get(invBody2.invoice.id).status, 'PAID')

    const delInvRes = await fetch(`${base}/invoices/${invBody2.invoice.id}`, { method: 'DELETE', headers })
    assert.equal(delInvRes.status, 200)
    assert.equal(invoices.has(invBody2.invoice.id), false)

    // 7. Cancel + reactivate subscriber clears canceledAt
    const cancelSubRes = await fetch(`${base}/sub_adv_1`, { method: 'DELETE', headers })
    assert.equal(cancelSubRes.status, 200)
    assert.equal(sub.status, 'CANCELLED')
    const resumeSubRes = await fetch(`${base}/sub_adv_1/resume`, { method: 'PATCH', headers })
    assert.equal(resumeSubRes.status, 200)
    assert.equal(sub.status, 'ACTIVE')
    assert.equal((sub as any).canceledAt, null)

    // 8. Bulk subscriber pause
    const bulkSubRes = await fetch(`${base}/bulk`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ids: ['sub_adv_1'], action: 'PAUSE' }),
    })
    assert.equal(bulkSubRes.status, 200)
    assert.equal((await bulkSubRes.json() as any).affected, 1)
    assert.equal(sub.status, 'PAUSED')

    // 9. Permanent delete plan
    const delPlanRes = await fetch(`${base}/plans/plan_adv_1?permanent=true`, { method: 'DELETE', headers })
    assert.equal(delPlanRes.status, 200)
    assert.equal(plans.has('plan_adv_1'), false)

    // 10. Permanent delete subscriber removes subscriber and its invoices
    const delSubRes = await fetch(`${base}/sub_adv_1?permanent=true`, { method: 'DELETE', headers })
    assert.equal(delSubRes.status, 200)
    assert.equal(subDeleted, true)
    assert.equal(invoices.size, 0)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})

test('confirmOrdinaryCheckout auto-learns customer InstaPay/Vodafone Cash account on first confirmed invoice', async () => {
  const { confirmOrdinaryCheckout } = await import('./settlementService.js')
  const webhooks: any[] = []
  let learnedSub: any = null

  const mockSub = {
    id: 'sub_learn_1',
    clientId: 'cl_learn',
    status: 'ACTIVE',
    senderHandle: null,
    nextBillingAt: new Date('2027-01-29T00:00:00Z'),
    metadata: { paymentMethod: 'CUSTOMER_CHOICE', userId: 'usr_99' },
  }
  const mockTx = {
    id: 'tx_learn_1',
    sessionId: 'sess_learn_1',
    clientId: 'cl_learn',
    paymentMethod: 'VODAFONE_CASH',
    senderHandle: '01077778888',
    amountEgp: 300,
    amountCents: 30000,
    currency: 'EGP',
    purpose: 'CHECKOUT',
    status: 'CONFIRMED',
    detectedAt: new Date('2026-12-29T12:00:00Z'),
    detectedRef: 'VF_REF_123',
    detectedAmountEgp: 300,
    detectedAmountCents: 30000,
    createdAt: new Date('2026-12-29T11:55:00Z'),
    expiresAt: new Date('2027-01-05T00:00:00Z'),
  }
  const mockClient = {
    id: 'cl_learn',
    webhookUrl: 'https://learn.example/webhook',
  }

  const orig = {
    transaction: db.$transaction,
    txUpdateMany: (db.transaction as any).updateMany,
    txFindUnique: (db.transaction as any).findUniqueOrThrow,
    clientUpdate: (db.client as any).update,
    clientFindUnique: (db.client as any).findUniqueOrThrow,
    invFindFirst: (db.customerInvoice as any).findFirst,
    invUpdateMany: (db.customerInvoice as any).updateMany,
    subUpdate: (db.customerSubscription as any).update,
    subUpdateMany: (db.customerSubscription as any).updateMany,
    whCreate: (db.webhookLog as any).create,
  }

  ;(db as any).$transaction = async (cb: any) => cb(db)
  ;(db.transaction as any).updateMany = async () => ({ count: 1 })
  ;(db.transaction as any).findUniqueOrThrow = async () => mockTx
  ;(db.client as any).update = async () => mockClient
  ;(db.client as any).findUniqueOrThrow = async () => mockClient
  ;(db.customerInvoice as any).findFirst = async () => ({
    id: 'inv_learn_1',
    invoiceNumber: 'INV-LEARN-1',
    subscriptionId: mockSub.id,
    customerName: 'Salma',
    customerEmail: 'salma@example.com',
    amountEgp: 300,
    billingPeriodStart: new Date('2026-12-29T00:00:00Z'),
    billingPeriodEnd: new Date('2027-01-29T00:00:00Z'),
    metadata: null,
    subscription: mockSub,
  })
  ;(db.customerInvoice as any).updateMany = async () => ({ count: 1 })
  ;(db.customerSubscription as any).update = async ({ data }: any) => {
    learnedSub = { ...mockSub, ...data }
    return learnedSub
  }
  ;(db.customerSubscription as any).updateMany = async () => ({ count: 1 })
  ;(db.webhookLog as any).create = async ({ data }: any) => {
    webhooks.push(data)
    return data
  }

  try {
    const result = await confirmOrdinaryCheckout({
      transactionId: mockTx.id,
      clientId: mockClient.id,
      allowedStatuses: ['PENDING'],
      senderHandle: '01077778888',
      paymentMethod: 'VODAFONE_CASH',
      detectedRef: 'VF_REF_123',
      detectedAt: mockTx.detectedAt,
      detectedAmountEgp: 300,
      detectedAmountCents: 30000,
    })
    assert.equal(result?.newlyConfirmed, true)
    assert.equal((learnedSub?.metadata as any)?.vodafoneCashWallet, '01077778888')
    const paidWh = webhooks.find((w) => w.event === 'subscription.invoice_paid')
    assert.ok(paidWh)
    const parsed = JSON.parse(paidWh.payload)
    assert.equal(parsed.data.paymentMethod, 'VODAFONE_CASH')
    assert.equal(parsed.data.manual, false)
    assert.deepEqual(parsed.data.metadata, { userId: 'usr_99' })
  } finally {
    ;(db as any).$transaction = orig.transaction
    ;(db.transaction as any).updateMany = orig.txUpdateMany
    ;(db.transaction as any).findUniqueOrThrow = orig.txFindUnique
    ;(db.client as any).update = orig.clientUpdate
    ;(db.client as any).findUniqueOrThrow = orig.clientFindUnique
    ;(db.customerInvoice as any).findFirst = orig.invFindFirst
    ;(db.customerInvoice as any).updateMany = orig.invUpdateMany
    ;(db.customerSubscription as any).update = orig.subUpdate
    ;(db.customerSubscription as any).updateMany = orig.subUpdateMany
    ;(db.webhookLog as any).create = orig.whCreate
  }
})

test('invoice and reminder emails match the exact payment method(s) enabled on the invoice', async () => {
  const { renderInvoiceEmail, renderReminderEmail } = await import('../views/subscriptionEmail.js')
  const base = {
    businessName: 'ZXC',
    customerName: 'Nariman Azoz',
    invoiceNumber: 'INV-20261229-2B39C3',
    amountEgp: 1,
    dueDate: new Date('2027-01-28T00:00:00Z'),
    checkoutUrl: 'https://nilepay.runasp.net/pay/sess_vf',
  }

  const vfInv = renderInvoiceEmail({ ...base, paymentMethod: 'VODAFONE_CASH' })
  assert.match(vfInv.html, /Vodafone Cash/)
  assert.match(vfInv.html, /Pay via Vodafone Cash Now/)
  assert.match(vfInv.html, /#E60000/)
  assert.doesNotMatch(vfInv.html, /instapay/i)
  assert.doesNotMatch(vfInv.text, /instapay/i)

  const vfRem = renderReminderEmail({ ...base, paymentMethod: 'VODAFONE_CASH' })
  assert.match(vfRem.html, /Complete Payment via Vodafone Cash/)
  assert.doesNotMatch(vfRem.html, /instapay/i)
  assert.doesNotMatch(vfRem.text, /instapay/i)

  const choiceInv = renderInvoiceEmail({ ...base, paymentMethod: 'CUSTOMER_CHOICE', oneTime: true })
  assert.match(choiceInv.html, /InstaPay or Vodafone Cash/)
  assert.match(choiceInv.html, /Pay Invoice Now/)
  assert.doesNotMatch(choiceInv.html, /recurring subscription invoice/i)

  const ipInv = renderInvoiceEmail({ ...base, paymentMethod: 'INSTAPAY' })
  assert.match(ipInv.html, /Pay via InstaPay Now/)
})
