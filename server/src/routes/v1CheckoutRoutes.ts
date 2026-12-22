import { Router, Request, Response } from 'express'
import { authenticateByApiKey } from '../services/authService.js'
import { createCheckoutSession, getCheckoutSession, CheckoutIdempotencyConflict, CheckoutValidationError } from '../services/checkoutService.js'
import { sendInternalError } from '../lib/safeError.js'
import { decryptCredential } from '../lib/credentialCrypto.js'

export const v1CheckoutRouter = Router()

// Middleware to authenticate merchant by API key
async function requireApiKey(req: Request, res: Response, next: () => void) {
  const authHeader = req.headers.authorization
  const bearerMatch = authHeader?.match(/^Bearer\s+([^\s]+)$/i)
  if (!bearerMatch) {
    return res.status(401).json({ ok: false, error: 'Missing Authorization header with API key' })
  }

  let client: Awaited<ReturnType<typeof authenticateByApiKey>>
  try {
    client = await authenticateByApiKey(bearerMatch[1])
  } catch (err: unknown) {
    // Express 4 does not catch async rejections; a database error must not crash the API.
    return sendInternalError(res, err, 'Authentication is temporarily unavailable')
  }
  if (!client) {
    return res.status(401).json({ ok: false, error: 'Invalid or deactivated API key' })
  }

  ;(req as unknown as { client: typeof client }).client = client
  next()
}

// ─── Create Checkout Session ────────────────────────────────────────

v1CheckoutRouter.post('/create', requireApiKey, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const { amountEgp, senderHandle, senderPhone, paymentMethod, note, productCategory, items, products, returnUrl, redirectUrl, storeUrl } = req.body
    const orderItems = items ?? products
    const finalReturnUrl = returnUrl || redirectUrl || storeUrl || undefined

    const checkout = await createCheckoutSession({
      client,
      idempotencyKey: req.get('Idempotency-Key'),
      amountEgp: amountEgp != null && !isNaN(Number(amountEgp)) ? Number(amountEgp) : undefined,
      senderHandle,
      senderPhone,
      paymentMethod,
      note,
      productCategory,
      items: orderItems,
      returnUrl: finalReturnUrl,
    })

    return res.status(201).json({
      ok: true,
      checkout,
    })
  } catch (err: unknown) {
    if (err instanceof CheckoutValidationError) {
      return res.status(err.status).json({ ok: false, error: err.message, ...(err instanceof CheckoutIdempotencyConflict ? {code:'IDEMPOTENCY_CONFLICT'} : {}) })
    }
    return sendInternalError(res, err, 'Unable to create checkout session')
  }
})

// ─── Check Checkout Status ──────────────────────────────────────────

v1CheckoutRouter.get('/status', requireApiKey, async (req: Request, res: Response) => {
  try {
    const client = (req as unknown as { client: any }).client
    const sessionId = req.query.sessionId as string

    if (!sessionId) {
      return res.status(400).json({ ok: false, error: 'sessionId query parameter is required' })
    }

    const tx = await getCheckoutSession(sessionId)
    if (!tx || tx.clientId !== client.id) {
      return res.status(404).json({ ok: false, error: 'Checkout session not found' })
    }

    return res.json({
      ok: true,
      checkout: {
        sessionId: tx.sessionId,
        status: tx.status,
        amountEgp: tx.amountEgp,
        productCategory: tx.productCategory,
        items: tx.items ?? null,
        currency: tx.currency,
        senderHandle: tx.senderHandle,
        paymentMethod: tx.paymentMethod,
        recipientHandle: tx.recipientHandle,
        detectedRef: tx.detectedRef,
        detectedAt: tx.detectedAt?.toISOString() ?? null,
        detectedAmountEgp: tx.detectedAmountEgp,
        createdAt: tx.createdAt.toISOString(),
        expiresAt: tx.expiresAt.toISOString(),
      },
    })
  } catch (err: unknown) {
    return sendInternalError(res, err, 'Failed to retrieve checkout status')
  }
})

// ─── Code Snippets Generator ────────────────────────────────────────

v1CheckoutRouter.get('/snippets', requireApiKey, (req: Request, res: Response) => {
  const client = (req as unknown as { client: any }).client
  const host = req.get('host') || 'localhost:3001'
  const protocol = req.protocol
  const baseUrl = `${protocol}://${host}`
  const apiKey = decryptCredential(client.apiKey) || 'YOUR_API_KEY'

  const curl = `curl -X POST ${baseUrl}/api/v1/checkout/create \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Idempotency-Key: order_1042_attempt_1" \\
  -d '{
    "amountEgp": 150.00,
    "senderHandle": "customer@instapay",
    "note": "Order #1042",
    "returnUrl": "https://your-store.example/payment-return",
    "items": [
      { "name": "Wireless Gaming Mouse", "quantity": 1, "unitPrice": 100.00 },
      { "name": "Mousepad Pro", "quantity": 1, "unitPrice": 50.00 }
    ]
  }'`

  const nodeJs = `const axios = require('axios');

async function createInstapayCheckout() {
  const response = await axios.post('${baseUrl}/api/v1/checkout/create', {
    amountEgp: 150.00,
    senderHandle: 'customer@instapay',
    note: 'Order #1042',
    returnUrl: 'https://your-store.example/payment-return',
    items: [
      { name: 'Wireless Gaming Mouse', quantity: 1, unitPrice: 100.00 },
      { name: 'Mousepad Pro', quantity: 1, unitPrice: 50.00 }
    ]
  }, {
    headers: {
      'Authorization': 'Bearer ${apiKey}',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'order_1042_attempt_1'
    }
  });

  console.log('Payment URL:', response.data.checkout.checkoutUrl);
}`

  const python = `import requests

url = "${baseUrl}/api/v1/checkout/create"
headers = {
    "Authorization": "Bearer ${apiKey}",
    "Content-Type": "application/json",
    "Idempotency-Key": "order_1042_attempt_1"
}
payload = {
    "amountEgp": 150.00,
    "senderHandle": "customer@instapay",
    "note": "Order #1042",
    "returnUrl": "https://your-store.example/payment-return",
    "items": [
        {"name": "Wireless Gaming Mouse", "quantity": 1, "unitPrice": 100.00},
        {"name": "Mousepad Pro", "quantity": 1, "unitPrice": 50.00}
    ]
}

response = requests.post(url, json=payload, headers=headers)
print("Checkout URL:", response.json()["checkout"]["checkoutUrl"])`

  const php = `<?php
$ch = curl_init('${baseUrl}/api/v1/checkout/create');
$payload = json_encode([
    'amountEgp' => 150.00,
    'senderHandle' => 'customer@instapay',
    'note' => 'Order #1042',
    'returnUrl' => 'https://your-store.example/payment-return',
    'items' => [
        ['name' => 'Wireless Gaming Mouse', 'quantity' => 1, 'unitPrice' => 100.00],
        ['name' => 'Mousepad Pro', 'quantity' => 1, 'unitPrice' => 50.00]
    ]
]);

curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => $payload,
    CURLOPT_HTTPHEADER => [
        'Authorization: Bearer ${apiKey}',
        'Content-Type: application/json',
        'Idempotency-Key: order_1042_attempt_1'
    ]
]);

$response = curl_exec($ch);
curl_close($ch);

$result = json_decode($response, true);
echo "Checkout URL: " . ($result['checkout']['checkoutUrl'] ?? '');`

  return res.json({
    ok: true,
    snippets: {
      curl,
      javascript: nodeJs,
      python,
      php,
    },
  })
})
