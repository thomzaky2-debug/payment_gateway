import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma, type Client } from '@prisma/client'
import { db } from '../db.js'
import { createCheckoutSession } from './checkoutService.js'

test('checkout categories reject invalid types and lengths before writing', async () => {
  for (const productCategory of [true, ['Electronics'], 'x'.repeat(101)]) {
    await assert.rejects(createCheckoutSession({ client: merchant(), amountEgp: 10, productCategory: productCategory as any }), /Product category/)
  }
})

test('checkout product order items reject invalid structures and sanitize valid items', async () => {
  await assert.rejects(
    createCheckoutSession({ client: merchant(), amountEgp: 10, items: [] as any }),
    /non-empty array/
  )
  await assert.rejects(
    createCheckoutSession({ client: merchant(), amountEgp: 10, items: [{ name: '', quantity: 1, unitPrice: 10 }] as any }),
    /valid name/
  )
  await assert.rejects(
    createCheckoutSession({ client: merchant(), amountEgp: 10, items: [{ name: 'Item', quantity: 0, unitPrice: 10 }] as any }),
    /positive quantity/
  )
  await assert.rejects(
    createCheckoutSession({ client: merchant(), amountEgp: 10, items: [{ name: 'Item', quantity: 1, unitPrice: -5 }] as any }),
    /positive unitPrice/
  )
  await assert.rejects(
    createCheckoutSession({ client: merchant(), amountEgp: 10, items: [{ name: 'Item', quantity: 1, unitPrice: 9.99 }] as any }),
    /must match the total/
  )
})

function replaceTransactionMethod(t: test.TestContext, replacement: (...args: any[]) => any) {
  const original = (db as any).$transaction
  ;(db as any).$transaction = replacement
  t.after(() => {
    ;(db as any).$transaction = original
  })
}

function replaceTransactionCreate(t: test.TestContext, replacement: (...args: any[]) => any) {
  const transactionModel = db.transaction as any
  const original = transactionModel.create
  transactionModel.create = replacement
  t.after(() => {
    transactionModel.create = original
  })
}

function merchant(overrides: Partial<Client> = {}): Client {
  return {
    id: 'merchant_test',
    slug: 'merchant-test',
    businessName: 'Test Merchant',
    businessType: 'E-commerce',
    instapayHandle: 'merchant@instapay',
    instapayPaymentUrl: null,
    vodafoneCashNumber: null,
    vodafoneCashPaymentUrl: null,
    vodafoneCashDeviceId: null,
    firstName: null,
    lastName: null,
    whatsappNumber: null,
    profileImageData: null,
    email: 'merchant@example.com',
    passwordHash: 'unused',
    apiKey: null,
    detectToken: null,
    apiKeyHash: null,
    detectTokenHash: null,
    apiKeyLastUsedAt: null,
    detectTokenLastUsedAt: null,
    approvalStatus: 'APPROVED',
    isActive: true,
    webhookUrl: null,
    webhookSecret: null,
    webhookSecretHash: null,
    checkoutTtlMin: 10,
    autoAcceptOverpaid: true,
    overpaidMaxExcessEgp: 100,
    underpaidToleranceEnabled: false,
    underpaidToleranceEgp: 5,
    subscriptionPlan: 'BASIC',
    subscriptionEndsAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    isFreeTrial: false,
    trialRedeemedAt: null,
    txLimit: 3,
    txCount: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletionRequestedAt: null,
    suspendedAt: null,
    deletedAt: null,
    ...overrides,
  }
}

test('checkout creation counts active pending reservations inside a serializable transaction', async (t) => {
  const freshClient = merchant({ txCount: 2, txLimit: 3 })
  let createCalls = 0
  let isolationLevel: unknown

  const transactionDb = {
    client: {
      findUnique: async () => freshClient,
    },
    transaction: {
      count: async (args: any) => {
        assert.equal(args.where.clientId, freshClient.id)
        assert.equal(args.where.purpose, 'CHECKOUT')
        assert.equal(args.where.status, 'PENDING')
        assert.ok(args.where.expiresAt.gt instanceof Date)
        return 1
      },
      create: async () => {
        createCalls += 1
        throw new Error('create must not run when confirmed plus reserved quota is full')
      },
    },
  }

  replaceTransactionMethod(t, async (operation: any, options: any) => {
    isolationLevel = options?.isolationLevel
    return operation(transactionDb)
  })

  await assert.rejects(
    createCheckoutSession({ client: merchant(), amountEgp: 25 }),
    /2 confirmed \+ 1 pending \/ 3/
  )
  assert.equal(isolationLevel, Prisma.TransactionIsolationLevel.Serializable)
  assert.equal(createCalls, 0)
})

test('checkout creation retries a serialization conflict before reserving capacity', async (t) => {
  const freshClient = merchant({ txCount: 0, txLimit: 2 })
  let transactionAttempts = 0

  const transactionDb = {
    client: {
      findUnique: async () => freshClient,
    },
    transaction: {
      count: async () => 0,
      create: async ({ data }: any) => ({
        ...data,
        id: 'transaction_test',
        createdAt: new Date(),
        detectedRef: null,
        detectedAt: null,
        detectedAmountEgp: null,
        detectedAmountCents: null,
      }),
    },
  }

  replaceTransactionMethod(t, async (operation: any, options: any) => {
    transactionAttempts += 1
    assert.equal(options?.isolationLevel, Prisma.TransactionIsolationLevel.Serializable)
    if (transactionAttempts === 1) throw { code: 'P2034' }
    return operation(transactionDb)
  })

  const checkout = await createCheckoutSession({
    client: freshClient,
    amountEgp: 12.34,
    senderHandle: 'customer@instapay',
    note: 'Order test',
  })

  assert.equal(transactionAttempts, 2)
  assert.match(checkout.sessionId, /^cmt_[a-f0-9]{24}$/)
  assert.equal(checkout.status, 'PENDING')
  assert.equal(checkout.amountEgp, 12.34)
  assert.equal(checkout.recipientHandle, freshClient.instapayHandle)
  assert.equal(checkout.senderHandle, 'customer@instapay')
})

test('subscription checkout creation remains outside ordinary checkout quota reservation', async (t) => {
  const client = merchant({ txCount: 3, txLimit: 3 })
  replaceTransactionMethod(t, async () => {
    throw new Error('subscription checkout must not enter the quota reservation transaction')
  })
  replaceTransactionCreate(t, async ({ data }: any) => ({
    ...data,
    id: 'subscription_transaction_test',
    createdAt: new Date(),
    detectedRef: null,
    detectedAt: null,
    detectedAmountEgp: null,
    detectedAmountCents: null,
  }))

  const checkout = await createCheckoutSession({
    client,
    amountEgp: 250,
    purpose: 'SUBSCRIPTION',
    subscriptionPlanName: 'PRO',
  })

  assert.equal(checkout.status, 'PENDING')
  assert.equal(checkout.amountEgp, 250)
  assert.equal(checkout.recipientHandle, client.instapayHandle)
})

test('createCheckoutSession persists a valid returnUrl on the session instead of the checkout URL', async (t) => {
  const freshClient = merchant()
  let createdData: any = null
  const transactionDb = {
    client: {
      findUnique: async () => freshClient,
      update: async () => freshClient,
    },
    transaction: {
      count: async () => 0,
      create: async ({ data }: any) => {
        createdData = data
        return {
          ...data,
          id: 'tx_return_url_test',
          createdAt: new Date(),
          detectedRef: null,
          detectedAt: null,
          detectedAmountEgp: null,
          detectedAmountCents: null,
        }
      },
    },
  }

  replaceTransactionMethod(t, async (operation: any) => operation(transactionDb))

  const checkout = await createCheckoutSession({
    client: freshClient,
    amountEgp: 45.0,
    senderHandle: 'customer@instapay',
    note: 'Order with return link',
    returnUrl: 'https://store.example.com/checkout/complete',
  })

  assert.equal(checkout.returnUrl, 'https://store.example.com/checkout/complete')
  assert.equal(createdData.returnUrl, 'https://store.example.com/checkout/complete')
  // A query-string return URL could be rewritten by anyone holding the link.
  assert.doesNotMatch(checkout.checkoutUrl, /returnUrl=/)
  assert.match(checkout.checkoutUrl, /\/pay\/cmt_[a-f0-9]{24}$/)
})

test('checkout normalises long decimals to piasters and reports the exact charged amount', async (t) => {
  for (const [requested, chargedEgp, chargedCents] of [[10.999, 11, 1100], [0.005, 0.01, 1]] as const) {
    const freshClient = merchant()
    let createdData: any = null
    const transactionDb = {
      client: { findUnique: async () => freshClient, update: async () => freshClient },
      transaction: {
        count: async () => 0,
        create: async ({ data }: any) => {
          createdData = data
          return { ...data, id: 'tx_rounding_test', createdAt: new Date(), detectedRef: null, detectedAt: null, detectedAmountEgp: null, detectedAmountCents: null }
        },
      },
    }
    replaceTransactionMethod(t, async (operation: any) => operation(transactionDb))

    const checkout = await createCheckoutSession({ client: freshClient, amountEgp: requested, senderHandle: 'customer@instapay' })

    assert.equal(checkout.amountChargedEgp, chargedEgp, `charged EGP for ${requested}`)
    assert.equal(checkout.amountChargedCents, chargedCents, `charged cents for ${requested}`)
    assert.equal(createdData.amountEgp, chargedEgp, 'stored amount matches the charged amount')
    assert.equal(createdData.amountCents, chargedCents, 'stored cents match the charged amount')
  }
})

test('checkout idempotency replays an existing session before reserving more quota', async t => {
  const freshClient=merchant({txLimit:1});let created:any=null,creates=0,counts=0;
  replaceTransactionMethod(t,async(operation:any)=>operation({client:{findUnique:async()=>freshClient},transaction:{
    findUnique:async()=>created,count:async()=>{counts++;return created?1:0;},
    create:async({data}:any)=>{creates++;created={...data,id:'keyed_transaction',createdAt:new Date()};return created;},
  }}));
  const input={client:freshClient,amountEgp:150,senderHandle:'customer@instapay',note:'Order #1042',idempotencyKey:'order_1042_attempt_1',returnUrl:'https://merchant.example/return'};
  const first=await createCheckoutSession(input);const replay=await createCheckoutSession({...input,note:' Order #1042 '});
  assert.equal(first.sessionId,replay.sessionId);assert.equal(first.checkoutUrl,replay.checkoutUrl);assert.equal(creates,1);assert.equal(counts,1);
  for(const change of [{amountEgp:151},{senderHandle:'other@instapay'},{returnUrl:'https://merchant.example/other'},{items:[{name:'Item',quantity:1,unitPrice:150}]}])await assert.rejects(createCheckoutSession({...input,...change}),{status:409});
  assert.equal(creates,1);
});
test('checkout keys and return URLs reject malformed input before database operations',async()=>{
  for(const idempotencyKey of ['', 'short', 'a'.repeat(129), 'key with spaces', ['header-array']])await assert.rejects(createCheckoutSession({client:merchant(),amountEgp:10,idempotencyKey:idempotencyKey as any}),/Idempotency-Key/);
  for(const returnUrl of ['javascript:alert(1)','//evil.example','https://user:password@example.com','/\\evil.example',42])await assert.rejects(createCheckoutSession({client:merchant(),amountEgp:10,returnUrl:returnUrl as any}),/returnUrl/);
});
test('a unique-key race retries the serializable transaction and returns the committed winner',async t=>{
  const client=merchant();let attempts=0,existing:any;
  replaceTransactionMethod(t,async(operation:any)=>{
    attempts++;
    return operation({client:{findUnique:async()=>client},transaction:{findUnique:async()=>existing,count:async()=>0,create:async({data}:any)=>{
      existing={...data,id:'winner',createdAt:new Date()};throw {code:'P2002'};
    }}});
  });
  const result=await createCheckoutSession({client,amountEgp:10,idempotencyKey:'same_order_attempt_1'});
  assert.equal(result.sessionId,existing.sessionId);assert.equal(attempts,2);
});
