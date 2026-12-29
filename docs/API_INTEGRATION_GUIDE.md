# NilePay merchant API integration guide

This guide describes the implemented checkout API and the complete runnable example. The merchant website also provides Node/TypeScript, Python, PHP, Go and cURL protocol examples. They are examples, not published SDK packages.

## API reference

Use the API origin shown in your merchant Developers/Documentation page. The current hosted origin is `https://nilepay-api-v2.runasp.net`; local development can use `http://localhost:3001`. Hosted checkout runs on the merchant frontend origin, not necessarily the API origin. Always use the returned `checkoutUrl`.

### Create checkout

`POST /api/v1/checkout/create` with `Authorization: Bearer <merchant-api-key>` and `Content-Type: application/json`. The optional `Idempotency-Key` follows the durable retry contract described below.

```json
{
  "amountEgp": 150,
  "senderHandle": "customer@instapay",
  "note": "Order #1042",
  "productCategory": "Digital license",
  "items": [{"name": "Digital license", "quantity": 1, "unitPrice": 150}],
  "returnUrl": "https://your-store.example/payment-return"
}
```

`amountEgp` must be positive and at most 10,000,000 EGP. When omitted, a nonempty item array supplies the total. If both are sent, their values must match to the nearest piastre or the request is rejected. Item names have 1–200 characters; quantities are positive and prices nonnegative; at most 100 items. `note` is optional text up to 1,000 characters; `productCategory` up to 100. If `senderHandle` is omitted, the customer can provide it in hosted checkout. `returnUrl` is optional: an HTTP(S) URL or local absolute path, without embedded credentials, backslashes or control characters. Use HTTPS in production; relative paths resolve on the hosted checkout origin. It is navigation only.

HTTP 201 returns `{ "ok": true, "checkout": { "sessionId", "status", "amountEgp", "currency", "productCategory", "items", "deepLinkUrl", "checkoutUrl", "recipientHandle", "senderHandle", "expiresAt", "returnUrl" } }`. The listed checkout members have their corresponding JSON values; use the runnable example to inspect a full response. Retrying the same key returns HTTP 201 with the original session (its current persisted status may differ); the status endpoint is authoritative for current expiry/settlement.

### Query status

`GET /api/v1/checkout/status?sessionId=<saved-session-id>` with server-side Bearer authentication. Only the owning merchant can query its session. The response is `{ok:true,checkout:{...}}` including `status`, expected `amountEgp`, `currency`, detection reference/amount/time, item details, creation and expiry. The detection timestamp is `detectedAt`, not a guaranteed `confirmedAt` property. Never infer payment solely from a return URL, note or client-side status.

### Errors and recovery

| HTTP | Meaning | Action |
| --- | --- | --- |
| 400 | Invalid fields, inactive/expired plan, or unavailable capacity | Read `error`, fix configuration/input; activate a plan deliberately when required. |
| 401 | Missing/invalid/deactivated API key | Check the server environment and account approval; update integrations after rotation. |
| 404 | Session absent or not owned by merchant | Check the saved session mapping and merchant key. |
| 409 | `IDEMPOTENCY_CONFLICT` | Same key was used with different checkout details. Restore the original request; use a new key only for a new, reconciled attempt. |
| 429 | Request throttled | Back off; retain the same checkout key and payload. |
| 503 | Capacity busy/transient service error | Retry with bounded backoff and the same key/payload; reconcile before starting another attempt. |
| Other 5xx / timeout | Outcome may be unknown | Retry the original keyed request; never fulfill without authenticated payment confirmation. |

### Supported integration examples

Node/TypeScript uses `npm install axios express @types/express @types/node` and a TypeScript runner such as `tsx`. Python creation uses `requests` and the webhook illustration uses `fastapi`/`uvicorn`. PHP needs cURL, JSON and hash extensions. Go uses the standard library. cURL signature experiments need OpenSSL. These short snippets illustrate the protocol and require your own durable fulfillment adapter. The Node + SQLite project below runs without third-party packages and implements the full order flow.

---

# NilePay: complete merchant integration walkthrough

This runnable Node.js example sells one digital license for 150 EGP. It includes a local mock gateway, real HTTP checkout creation, a durable SQLite order/session mapping, HMAC verification, duplicate-safe fulfillment, a browser return page and authenticated server-side status reconciliation. It requires Node 22.13+ (22.x). No npm packages are needed. SQLite is built into Node; Node may print an experimental SQLite warning.

## 1. Run safely with no live payments

Download and extract `/integration/nilepay-node-merchant.zip` from your merchant website. Open the extracted folder:

```sh
cp .env.example .env
npm test
npm run mock
```

Keep the mock running. In a second terminal in the same directory:

```sh
npm start
```

Open `http://localhost:8080`. The mock at `http://localhost:8090` never contacts NilePay, InstaPay or a bank.

1. Leave the example sender as `customer@instapay` and click **Create / retry checkout**. The merchant server uses its own catalog price, saves the request and sends `Idempotency-Key: merchant-order-1042-attempt-1`.
2. Click the create button again: the same session is returned. Changing the sender on that existing order is rejected. Retries must reuse the same payload and key.
3. Open checkout. Click **Simulate confirmation and signed webhook**. The mock sends the exact raw JSON with signed headers to `/webhooks/nilepay`, then returns to `/return`.
4. Click **Check payment status**. The order is `PAID` with one durable digital license. Repeat confirmation or status checks: the license stays the same.
5. Restart the merchant server while keeping the mock running. The saved order and license remain. Restarting the mock clears only its teaching sessions; use a fresh demo database when starting a new mock run. Stop the merchant first and set a new `DATABASE_FILE` in `.env`; do not delete a real merchant database.

## 2. Understand the production API flow

The merchant website's Developers page shows your API key and webhook secret after account approval. Keep both on your server. Complete the merchant's InstaPay/payment configuration and activate a valid plan or eligible trial. Install/configure the Merchant detector and enable notification access; it needs connectivity to report receipts. A checkout is confirmed from verified payment detection, never because a customer returns to your site.

The merchant website's **Live checkout tool** creates real pending sessions and reserves quota. It is not a bank sandbox, does not simulate receipt detection, and does not silently activate a trial. The local mock above is the isolated teaching environment.

Your server creates `POST /api/v1/checkout/create` with Bearer API authentication. Calculate price and items from your database, persist an immutable order and stable key, then save `checkout.sessionId` and redirect the customer to `checkout.checkoutUrl`. Use `GET /api/v1/checkout/status?sessionId=...` from your server if webhook delivery is delayed. Limit polling (for example once every 10 seconds while pending, stop at a terminal state); never expose the API key in browser JavaScript.

Fields: `amountEgp` is the EGP order total; if omitted and `items` are present, it is calculated from the items. `items` has at most 100 `{name,quantity,unitPrice,category?}` rows. Keep your amount consistent with the item total. `senderHandle` is the customer's real InstaPay handle; `note` is a human reference, not a trusted order identifier. `productCategory` is optional text up to 100 characters. `returnUrl` optionally specifies an HTTP(S) URL or local absolute path; use your HTTPS merchant return endpoint in production. It controls navigation only and is not proof of payment.

### Vodafone Cash and hosted payment choice

In merchant **Settings → Checkout**, save the Vodafone Cash receiving wallet. Select the NilePay Merchant detector that receives its SMS messages to match older VF-Cash receipts that omit the destination number.

You can also paste the optional Ana Vodafone transfer link for that wallet, in the format `http://vf.eg/vfcash?id=mt&qrId=EXAMPLE`. NilePay saves it over HTTPS. The hosted checkout offers the link alongside the wallet number after the payer supplies their sending number.

- Use `paymentMethod: "CUSTOMER_CHOICE"` to let the customer choose on the hosted checkout. The customer must provide the wallet number they will pay from before the Vodafone Cash instructions appear. A new checkout without a sender or explicit method also offers the choice when the merchant has configured Vodafone Cash.
- Use `paymentMethod: "VODAFONE_CASH"` with `senderPhone` if your integration has already collected the payer’s wallet number. Redirect to `checkoutUrl` for transfer instructions.
- Use `paymentMethod: "INSTAPAY"` for InstaPay only. Existing integrations that supply `senderHandle` continue using InstaPay by default.

The status API and confirmation webhook include `paymentMethod`. A Vodafone Cash receipt that matches its checkout confirms immediately, exactly like InstaPay, and fires the same `payment.confirmed` webhook. A receipt for a different amount follows the merchant's tolerance policy: inside the configured tolerance or overpayment limit it confirms as `CONFIRMED` with `detectedAmountEgp` recorded, otherwise the checkout becomes `UNDERPAID` or `OVERPAID`, the `payment.underpaid` or `payment.overpaid` event fires, and the merchant confirms or rejects it in Review. Only a `CONFIRMED` state can trigger fulfillment.

Each `transaction` object also carries `statusChangedAt`. Delivery is at-least-once and retries use the same `eventId`, but a retried event can arrive after a newer one for the same session, so compare `statusChangedAt` (or re-read the status endpoint) before acting, and treat `CONFIRMED` as final. The InstaPay detector reads notifications on the merchant's own phone, signed into the InstaPay account whose handle is configured in Checkout settings; the receiving account is guaranteed by that device, not by the notification text. `INSTAPAY_CONFIRM_AMOUNT_ONLY=false` sends amount-only matches to the review queue instead of confirming them.

### Checkout retries

Send an optional `Idempotency-Key` of 8–128 ASCII letters, digits, `.`, `_`, `:`, or `-`, scoped to your merchant account. Persist one key per order/payment attempt before calling the gateway. Repeating the same normalized request returns the same session without reserving additional quota; changing its amount, sender, note, items, category or return URL returns HTTP 409 `IDEMPOTENCY_CONFLICT`. The association lasts while the checkout record is retained; there is no automatic 24-hour reset. A retry after expiry still returns that checkout. Check its status, and create a deliberately new attempt/key for a replacement payment only after reconciling the original order. Never generate a timestamp or random key on every network retry.

### Signed webhooks and fulfillment

In merchant **Settings → Webhooks**, configure your public HTTPS URL ending `/webhooks/nilepay`. Retrieve the webhook secret from Developers. The three required headers are `X-Instapay-Event-Id`, `X-Instapay-Timestamp` (Unix seconds), and `X-Instapay-Signature: v1=<hex>`. Compute HMAC-SHA256 over `<timestamp>.<exact raw body bytes>`, compare in constant time, and reject timestamps more than 300 seconds from your clock. Signature version is also advertised in `X-Instapay-Signature-Version`.

The delivery timestamp is a header only. The event ID is sent both as the `X-Instapay-Event-Id` header and as `eventId` inside the signed JSON body; deduplicate on the body value, because only the body is covered by the signature. Payloads have `event`, `eventId`, merchant details and `transaction` (including `sessionId`, expected `amountEgp`, `currency`, `status`, and detection fields). Use `detectedAt`, not a guaranteed `confirmedAt` field. Underpaid/overpaid/expired events inform your reconciliation workflow and never independently authorize fulfillment; fulfill only an authenticated `CONFIRMED` transaction mapped to an order with matching expected amount/currency. Auto-accepted overpayments and configured tolerances may be represented by a confirmed transaction, so the expected order amount and authenticated final status are authoritative.

`fulfillment.mjs` commits the event ledger, PAID order, unique digital license, and durable `outbox_jobs` entries in one SQLite transaction. Return 2xx only after committing. If a webhook arrives before session mapping is stored, return 503 so it can be retried. Repeated events and different events for an already paid session cannot grant a second license or duplicate outbox jobs. Polling uses the same fulfillment function and cannot duplicate a license.

### Multi-service routing: One Webhook as a Central Event Router

Rather than registering multiple webhook URLs in the payment gateway (which requires managing multiple secrets, signatures, and partial-failure retries across independent endpoints), configure **one primary webhook endpoint** (`/webhooks/nilepay`) on your backend and fan out internally after your atomic database commit:

1. **Verify once**: Check the HMAC-SHA256 signature and 300-second timestamp window at your single receiver endpoint.
2. **Commit & deduplicate atomically**: Save `X-Instapay-Event-Id`, mark the order `PAID`, and insert downstream jobs into `outbox_jobs` (`notifications`, `crm_accounting`, etc.) inside one database transaction.
3. **Acknowledge immediately**: Return `HTTP 200 OK` within milliseconds so gateway delivery completes cleanly.
4. **Fan out asynchronously**: Call `dispatchOutbox(db, { notifications, crm_accounting })` (or a background worker queue) to notify Email/WhatsApp/SMS services, ERP/CRM, and accounting systems without risking duplicate fulfillment or webhook timeouts.

Gateway delivery retries use backoff of 1 minute, 5 minutes, 15 minutes, 1 hour and 6 hours for ordinary delivery failures. An uncertain delivery result may pause for manual review rather than retry automatically. Review delivery logs, keep event deduplication durable, and reconcile through the authenticated status endpoint.

## 3. Connect deliberately to live NilePay

Stop the example and edit `.env` using the API origin shown in the merchant portal:

```dotenv
NILEPAY_API_URL=https://nilepay-api-v2.runasp.net
NILEPAY_API_KEY=YOUR_REAL_SERVER_SIDE_API_KEY
NILEPAY_WEBHOOK_SECRET=YOUR_REAL_WEBHOOK_SECRET
APP_URL=https://YOUR_MERCHANT_HTTPS_HOST
ALLOW_LIVE_CHECKOUT=true
```

The host above is the current hosted API; use your portal's configured API origin if it differs. Serve the localhost example behind an HTTPS reverse proxy/tunnel and configure the webhook URL in Settings. TLS is required for public deployment; do not claim a particular TLS version is guaranteed by these examples. The demo intentionally binds to loopback. Its fixed order and unauthenticated browser controls are for learning only: add your real customer authentication/authorization, CSRF protection, order creation, inventory policy and deployment monitoring before exposing storefront routes publicly. Protect order/status/license access by customer ownership. Keep `.env` and SQLite files outside public web directories, back up your database and rotate exposed credentials.

Do not use example handles or mock secrets for live payments. A live checkout requires a genuine customer transfer; do not mark orders paid manually to test production.

## 4. Launch acceptance checks

Start with every item unchecked. Verify checkout create/retry/conflict behavior; valid and invalid signatures; timestamp rejection; duplicate deliveries; unknown sessions; amount/currency mismatches; underpaid/overpaid/expired handling; no fulfillment from browser return; process restart persistence; status reconciliation; key rotation; and failed-delivery logs. `npm test` covers fulfillment and verification. The repository additionally runs a local end-to-end HTTP flow and real-PostgreSQL gateway concurrency tests.

---

## 5. Recurring Subscriptions & Invoices API (`/api/v1/subscriptions`)

Authenticate every request with `Authorization: Bearer <merchant-api-key>`. All resources are strictly scoped to your merchant account.

### Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/subscriptions/stats` | MRR, active/paused/past-due counts, collection rate, 7-day forecast |
| `GET` | `/api/v1/subscriptions/plans` | List active plans (`?includeInactive=true` for paused plans) |
| `POST` | `/api/v1/subscriptions/plans` | Create a reusable recurring plan |
| `PATCH` | `/api/v1/subscriptions/plans/:id` | Update, pause, or reactivate a plan |
| `DELETE` | `/api/v1/subscriptions/plans/:id` | Deactivate plan (`?permanent=true` deletes permanently) |
| `POST` | `/api/v1/subscriptions` | Create subscription (defaults to `chargeNow: true`; supports `Idempotency-Key`, `upfrontCycles`, `returnUrl`, `metadata`) |
| `GET` | `/api/v1/subscriptions` | List/filter subscriptions (`?status=&email=&search=&page=&limit=`) |
| `GET` | `/api/v1/subscriptions/:id` | Fetch subscription and recent 50 invoices with live `checkoutUrl` |
| `PATCH` | `/api/v1/subscriptions/:id` | Update subscriber, payment method, wallet, `returnUrl`, or `metadata` |
| `POST` | `/api/v1/subscriptions/:id/invoices` | Issue an on-demand invoice (`{ cycles?, returnUrl? }`) |
| `POST` | `/api/v1/subscriptions/:id/pause` | Pause billing schedule |
| `POST` | `/api/v1/subscriptions/:id/resume` | Resume or reactivate a paused/cancelled subscription |
| `POST` | `/api/v1/subscriptions/:id/cancel` | Cancel subscription (`DELETE /:id?permanent=true` deletes permanently) |
| `GET` | `/api/v1/subscriptions/invoices` | List/filter invoices (`?status=&subscriptionId=&email=&search=&page=&limit=`) |
| `POST` | `/api/v1/subscriptions/invoices` | Create a **one-time immediate invoice** (no recurring schedule) |
| `GET` | `/api/v1/subscriptions/invoices/:id` | Fetch invoice with live `checkoutUrl` and linked transaction |
| `POST` | `/api/v1/subscriptions/invoices/:id/mark-paid` | Manually mark paid (fires `subscription.invoice_paid` with `manual: true`) |
| `POST` | `/api/v1/subscriptions/invoices/:id/mark-unpaid` | Revert to `PENDING` (never overwrites real bank-confirmed refs) |
| `POST` | `/api/v1/subscriptions/invoices/:id/void` | Void an unpaid invoice and reject its pending checkout |
| `POST` | `/api/v1/subscriptions/invoices/:id/resend` | Resend invoice reminder email & fire `subscription.invoice_reminder` |
| `DELETE` | `/api/v1/subscriptions/invoices/:id` | Permanently delete invoice and reject any pending checkout |

### Collecting Without Client Payment Details & Auto-Learn

`senderHandle` (InstaPay) and `vodafoneCashWallet` (Vodafone Cash) are **optional**. When omitted, the customer enters their own account on the hosted checkout page (`checkoutUrl`). Once the first payment is confirmed, NilePay **auto-learns** that verified InstaPay handle or Vodafone Cash wallet onto the subscription for future renewals without overwriting an already-saved value.

### Pay-at-Once Options

Because InstaPay and Vodafone Cash are customer-authorized push transfers (not card auto-debit), you can collect immediately using:

1. **Immediate first invoice (`chargeNow: true`, default on API create):** returns `checkoutUrl` directly in `POST /api/v1/subscriptions`.
2. **Multi-cycle upfront collection (`upfrontCycles: 3` or `{ cycles: 3 }` on `POST /:id/invoices`):** collects multiple cycles in a single checkout link and advances `nextBillingAt` by all paid cycles.
3. **One-Time Immediate Invoice (`POST /api/v1/subscriptions/invoices`):** issues a standalone invoice with no recurring schedule.

### Webhook Events

All events are signed with the same HMAC-SHA256 `X-Instapay-Signature` header and carry your public `metadata` (internal keys such as `paymentMethod`, `vodafoneCashWallet`, `returnUrl`, `idempotencyKey`, `upfrontCycles`, and `oneTime` are stripped from `metadata`):

- `subscription.created`
- `subscription.invoice_created` (includes `checkoutUrl`, `paymentMethod`, `allowPaymentChoice`, `cycles`/`oneTime`, `billingPeriodStart`, `billingPeriodEnd`, `metadata`)
- `subscription.invoice_paid` (includes `paymentMethod`, `billingPeriodStart`, `billingPeriodEnd`, `nextBillingAt`, `manual`, `metadata`)
- `subscription.invoice_reminder` (includes live `checkoutUrl`, `metadata`)
- `subscription.past_due` (includes live `checkoutUrl`, `metadata`)
- `subscription.paused` / `subscription.resumed` / `subscription.cancelled`
