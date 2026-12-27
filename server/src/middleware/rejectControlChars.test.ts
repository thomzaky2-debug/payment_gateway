import assert from 'node:assert/strict'
import test from 'node:test'
import { rejectControlChars } from './rejectControlChars.js'

function invoke(req: { originalUrl?: string; path?: string; query?: any; body?: any }) {
  let nextCalled = false
  let statusCode = 200
  let body: any = null
  const res = {
    status(code: number) {
      statusCode = code
      return res
    },
    json(payload: any) {
      body = payload
      return res
    },
  }
  rejectControlChars(
    { originalUrl: '/api/test', path: '/api/test', query: {}, body: {}, ...req } as any,
    res as any,
    () => { nextCalled = true },
  )
  return { nextCalled, statusCode, body }
}

test('rejectControlChars rejects encoded NUL, query NUL, and nested body control chars', () => {
  const urlRes = invoke({ originalUrl: '/api/transactions?search=abc%00def' })
  assert.equal(urlRes.nextCalled, false)
  assert.equal(urlRes.statusCode, 400)
  assert.equal(urlRes.body?.ok, false)

  const queryRes = invoke({ query: { search: 'hello\u0000world' } })
  assert.equal(queryRes.nextCalled, false)
  assert.equal(queryRes.statusCode, 400)

  const bodyRes = invoke({ body: { nested: [{ note: 'bell\u0007char' }] } })
  assert.equal(bodyRes.nextCalled, false)
  assert.equal(bodyRes.statusCode, 400)

  const badKeyRes = invoke({ body: { ['bad\u0000key']: 'ok' } })
  assert.equal(badKeyRes.nextCalled, false)
  assert.equal(badKeyRes.statusCode, 400)
})

test('rejectControlChars allows normal ASCII, Arabic UTF-8, tabs, and newlines', () => {
  const res = invoke({
    originalUrl: '/api/transactions?search=%D8%AF%D9%81%D8%B9',
    path: '/api/transactions',
    query: { search: 'دفع' },
    body: {
      note: 'Line 1\nLine 2\r\nIndented\tvalue — تأكيد الدفع',
      amount: 150.25,
    },
  })
  assert.equal(res.nextCalled, true)
  assert.equal(res.statusCode, 200)
})
