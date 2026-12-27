import assert from 'node:assert/strict'
import test from 'node:test'
import { isDatabaseUnavailableError, sendInternalError } from './safeError.js'

function mockRes() {
  const headers: Record<string, string> = {}
  let statusCode = 200
  let body: any = null
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value
    },
    status(code: number) {
      statusCode = code
      return res
    },
    json(payload: any) {
      body = payload
      return res
    },
  }
  return {
    res: res as any,
    get statusCode() { return statusCode },
    get body() { return body },
    get headers() { return headers },
  }
}

test('isDatabaseUnavailableError matches Prisma/Postgres/socket outage errors only', () => {
  const initErr = Object.assign(new Error('Initialization failed'), { name: 'PrismaClientInitializationError' })
  assert.equal(isDatabaseUnavailableError(initErr), true)
  assert.equal(isDatabaseUnavailableError(Object.assign(new Error('unreachable'), { code: 'P1001' })), true)
  assert.equal(isDatabaseUnavailableError(Object.assign(new Error('pool timeout'), { code: 'P2024' })), true)
  assert.equal(isDatabaseUnavailableError(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })), true)
  assert.equal(isDatabaseUnavailableError(Object.assign(new Error('starting up'), { code: '57P03' })), true)
  assert.equal(isDatabaseUnavailableError(new Error('Nested', { cause: { code: 'P1001' } })), true)

  assert.equal(isDatabaseUnavailableError(new Error('Unique constraint failed')), false)
  assert.equal(isDatabaseUnavailableError(Object.assign(new Error('bad input'), { code: 'P2002' })), false)
  assert.equal(isDatabaseUnavailableError(null), false)
})

test('sendInternalError maps DB outages to 503 with Retry-After and keeps 500 for other errors', () => {
  const dbRes = mockRes()
  sendInternalError(dbRes.res, Object.assign(new Error('down'), { code: 'P1001' }))
  assert.equal(dbRes.statusCode, 503)
  assert.equal(dbRes.headers['retry-after'], '5')
  assert.equal(dbRes.body?.ok, false)

  const appRes = mockRes()
  sendInternalError(appRes.res, new Error('unexpected bug'), 'Fallback error')
  assert.equal(appRes.statusCode, 500)
  assert.equal(appRes.headers['retry-after'], undefined)
  assert.equal(appRes.body?.ok, false)
})
