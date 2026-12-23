# InstaPay Payment Gateway & Dashboard

A production-ready, full-stack payment gateway ecosystem for Egyptian merchants utilizing InstaPay. Integrates automated Android notification receipt detection, hosted customer checkout pages, a modular merchant dashboard, real-time WebSocket payment confirmation, HMAC-SHA256 signed webhooks with automated retries, and companion Android apps.

---

## 🏛️ Architecture & Refactored Highlights

This codebase brings together the refined modular React dashboard UI with a production-grade backend engine, resolving the architectural flaws and technical debt of legacy monoliths:

1. **Eliminated "God File" Monoliths**:
   - Replaced bloated 2,500-line single-file pages with modular, focused components (`pages/`, `components/`, and clean hooks).
2. **Decoupled Service Layer**:
   - All critical domain logic extracted into dedicated, testable service modules:
     - `server/src/services/matcherService.ts`: Core InstaPay notification matching algorithm with 3 fallbacks, handle normalization, grace periods, and underpayment/overpayment handling. A fallback only auto-confirms when exactly one checkout can own the payment; anything ambiguous lands in the merchant's review queue instead of being guessed.
     - `server/src/services/webhookService.ts`: HMAC-SHA256 signature generation (`X-Instapay-Signature`, `X-Instapay-Timestamp`, `X-Instapay-Event-Id`) and payload dispatching.
     - `server/src/services/checkoutService.ts`: Hosted checkout session lifecycle and deep-link generation.
     - `server/src/services/notificationService.ts`: Real-time Socket.IO room broadcaster (`checkout:<sessionId>`).
     - `server/src/services/authService.ts`: Scrypt password hashing with constant-time verification and peppered token hashing.
3. **Automated Background Webhook Retry Worker**:
   - `server/src/workers/webhookRetryWorker.ts` actively polls `WebhookLog` every 30 seconds for failed deliveries, executing automatic retries with exponential backoff (1m, 5m, 15m, 1h, 6h).
4. **Unified Single PostgreSQL / Supabase Schema**:
   - Consolidated into a single `prisma/schema.prisma` targeting Supabase PostgreSQL (supporting both connection poolers and direct migration URLs).
5. **High Financial Precision**:
   - Integer cents (`amountCents`) stored alongside EGP floats to prevent JavaScript floating-point rounding errors.

The principal model, session lifecycle, payment authorization rules, and production checklist are documented in [Authentication & Authorization Architecture](docs/AUTHENTICATION_AUTHORIZATION.md).

---

## 🔄 High-Level Payment & Matching Lifecycle

```text
Customer / E-Commerce Checkout
  │
  │ 1. POST /api/v1/checkout/create (with merchant apiKey)
  ▼
Gateway Server (Port 3001)
  │
  │ 2. Creates PENDING Transaction & returns hosted URL (/pay/:sessionId)
  ▼
Customer Hosted Checkout Screen (/pay/:sessionId)
  │
  │ 3. Joins Socket.IO room `checkout:<sessionId>` & displays InstaPay details / QR
  ▼
Customer pays via Official InstaPay App
  │
  │ 4. Customer transfers exact EGP amount to merchant's InstaPay handle
  ▼
Merchant Android Phone (Receiving Device)
  │
  │ 5. Official InstaPay app posts "Received Payment" push notification
  ▼
Detector APK (NotificationListenerService)
  │
  │ 6. Regex parses amount and sender handle, POSTs /api/webhooks/instapay (detectToken)
  ▼
Gateway Matcher Service
  │
  │ 7. Matches PENDING transaction idempotently; updates status to CONFIRMED
  ├──▶ 8. Socket.IO emits `checkout:update` -> Customer screen immediately flips green!
  └──▶ 9. Webhook Service sends HMAC-SHA256 signed callback to merchant backend
```

---

## 📦 Project Layout

| Directory / File | Description |
| :--- | :--- |
| `src/` | Modular React 18 + Vite frontend dashboard and customer hosted checkout page |
| `src/pages/CheckoutPayPage.tsx` | Customer-facing hosted checkout with live countdown and Socket.IO real-time confirmation |
| `src/services/api.ts` | Centralized frontend API client |
| `server/src/` | Express + TypeScript API server & WebSocket engine |
| `server/src/services/` | Decoupled domain services (`matcherService`, `webhookService`, `checkoutService`, etc.) |
| `server/src/workers/` | Automated background webhook retry worker |
| `prisma/schema.prisma` | Unified PostgreSQL schema for Supabase |
| `mobile/merchant/` | NilePay Merchant Android app, including payment detection (`com.nilepay.merchant`) |
| `mobile/admin/` | NilePay Admin Android app foundation (`com.nilepay.admin`) |
| `mobile/designsystem/` | Shared Compose UI, theme, fonts, and branding |
| `mobile/core/` | Shared Android API client and secure session handling |

---

## 🚀 Quick Start (Local Development)

### 1. Prerequisites
- **Node.js 22.20+**
- **npm**
- A **Supabase** project (or local PostgreSQL database)

### 2. Environment Configuration
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Copy the exact Supabase connection strings from **Dashboard → Connect**:
```env
DATABASE_URL="postgresql://postgres.[PROJECT-REF]:[PASSWORD]@[POOLER-HOST]:5432/postgres?sslmode=require"
DIRECT_URL="postgresql://postgres:[PASSWORD]@db.[PROJECT-REF].supabase.co:5432/postgres?sslmode=require"
OWNER_SECRET="generate-with-openssl-rand-hex-32"
TOKEN_PEPPER="generate-with-openssl-rand-hex-32"
```

### 3. Generate Database Client & Seed Plans
```bash
npm run db:generate
npm run db:migrate
npm run db:seed
```

For an existing database created before migration tracking, mark the baseline
once before deploying migrations: `npx prisma migrate resolve --applied 20261011180000_baseline`.

## Hosted deployment

Deploy with Node.js 22.20+ (pinned in `.nvmrc` and `netlify.toml`). Before
starting any new API instance, apply the tracked migrations exactly once:

```bash
npm ci
npm run db:generate
npm run db:migrate
```

Use Supabase PostgreSQL for `DATABASE_URL` and `DIRECT_URL`; copy the exact
connection strings from **Supabase Dashboard → Connect** rather than editing a
sample host manually. Hosted rate limiting uses Upstash Redis. Set
`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` from the Upstash
database's **Connect** tab. Do not start the new server before `db:migrate`
completes.

### Separate admin subdomain

Serve the same static build at a dedicated hostname such as
`https://admin.example.com`, with the API at `https://api.example.com`. Set
these host secrets/build variables before building the frontend and starting
the API:

```env
CLIENT_URL=https://app.example.com
ADMIN_URL=https://admin.example.com
VITE_ADMIN_URL=https://admin.example.com
VITE_API_BASE_URL=https://api.example.com
ALLOWED_ORIGINS=https://checkout.example.com
```

`ADMIN_URL` is mandatory in hosted mode and must differ from `CLIENT_URL`.
The API accepts browser `/api/admin` traffic only from that exact admin origin;
the mobile admin app continues to authenticate with a bearer token. Point both
the `app` and `admin` DNS records at the static host, and point `api` at the
Node API host. Do not route the admin hostname through the merchant frontend.

### MonsterASP.NET

Create three independently deployable hosts on one registrable domain:
`app.example.com`, `admin.example.com`, and `api.example.com`. Deploy the API
from GitHub as a **Node.js SSR app** with build command `npm run build` and
start command `npm start`. Deploy the frontend repository twice as a **Build
Node.js SPA** with output directory `dist`; the checked-in
[`public/web.config`](public/web.config) is copied into `dist` and supplies
IIS route fallback and browser security headers.

Set secrets only in the API host's environment settings, including a distinct
`CREDENTIAL_ENCRYPTION_KEY`; do not upload `.env`. Set the two `VITE_*`
variables in each static-site build. When the API build has no database credentials, run the migrations from a
trusted checkout of the release before publishing the API. Set `DATABASE_URL`
and `DIRECT_URL` to the production PostgreSQL connections in that shell, then
run `npm ci`, `npm run db:migrate`, and `npx --no-install prisma migrate status`.
The running web process does not launch the migration CLI.
Monitor `/api/health` for process liveness and `/api/health/ready` for
portal schema and webhook-delivery readiness.

Before switching traffic, confirm MonsterASP supplies Node.js 22.20+, keeps
the API process alive for the webhook worker, permits outbound Supabase,
Upstash and SMTP connections, and supports Socket.IO WebSocket upgrades.

### OTP email sender (Gmail)

Merchant OTPs are sent through SMTP. For `instapay.payment.gateway@gmail.com`,
enable Google 2-Step Verification, create a Google **App Password**, then set
these values in the host's secret/environment settings (never commit the app
password):

```env
EMAIL_FROM="InstaPay Payment Gateway <instapay.payment.gateway@gmail.com>"
SMTP_HOST="smtp.gmail.com"
SMTP_PORT=465
SMTP_USER="instapay.payment.gateway@gmail.com"
SMTP_PASS="your-16-character-google-app-password"
```

### 4. Start Development Servers
Run both backend API (port 3001) and Vite frontend (port 3000) concurrently:
```bash
npm run dev
```
- Dashboard UI: `http://localhost:3000`
- Backend API & WebSockets: `http://localhost:3001`
- Customer Checkout: `http://localhost:3000/pay/:sessionId`

---

## 📲 Android Companion APK Setup

1. Configure the release gateway URL and external signing credentials described in [Authentication & Authorization Architecture](docs/AUTHENTICATION_AUTHORIZATION.md).
2. Build and verify the current NilePay Merchant release from `mobile/`; see `mobile/PLAY_RELEASE_READINESS.md` before distribution.
3. Install the verified APK and sign in with your merchant email, password, and OTP.
4. When prompted, grant **Notification Listener Permission** in Android settings.
5. In your device's battery settings, set background activity to **Unrestricted** (prevents aggressive OEM task killers from stopping the listener).

---

## 📡 Merchant Checkout API

### Create a Checkout
```bash
curl -X POST http://localhost:3001/api/v1/checkout/create \
  -H "Authorization: Bearer <MERCHANT_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "amountEgp": 150.00,
    "senderHandle": "customer@instapay",
    "note": "Order #1042"
  }'
```

**Response:**
```json
{
  "ok": true,
  "checkout": {
    "sessionId": "cmt_8f2a1b9c...",
    "status": "PENDING",
    "amountEgp": 150,
    "currency": "EGP",
    "deepLinkUrl": "https://ipn.eg/S/merchant/instapay/TOKEN",
    "checkoutUrl": "http://localhost:3000/pay/cmt_8f2a1b9c...",
    "expiresAt": "2026-09-29T14:45:00.000Z"
  }
}
```

### Check Checkout Status
```bash
curl http://localhost:3001/api/v1/checkout/status?sessionId=cmt_8f2a1b9c... \
  -H "Authorization: Bearer <MERCHANT_API_KEY>"
```

---

## 🔐 Webhook Signature Verification

When a payment is confirmed, the gateway sends a signed POST request to your `webhookUrl`:

**Headers:**
```http
X-Instapay-Event-Id: evt_8f12a...
X-Instapay-Timestamp: 1727612345
X-Instapay-Signature-Version: v1
X-Instapay-Signature: v1=3f8a2c1b...
```

**Node.js Verification Example:**
```javascript
const crypto = require('crypto');

function verifyWebhook(rawBody, signatureHeader, timestamp, webhookSecret) {
  const baseString = `${timestamp}.${rawBody}`;
  const expected = 'v1=' + crypto.createHmac('sha256', webhookSecret).update(baseString).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expected));
}
```


## Payment Methods

NilePay supports both **InstaPay** and **Vodafone Cash** (`INSTAPAY` and `VODAFONE_CASH`) via the same NilePay Merchant Android detector app and hosted checkout page.
