import { Response } from 'express'

/**
 * Determines if the current environment is development or test.
 * Any other environment (production, staging, or undefined) fails closed.
 */
export function isDevOrTest(): boolean {
  const env = (process.env.NODE_ENV || '').toLowerCase().trim()
  return env === 'development' || env === 'test'
}

/**
 * Returns a sanitized error message for client responses.
 * Fails closed: Only returns raw error.message if explicitly in development or test mode.
 */
export function safeErrorMessage(err: unknown, fallback = 'Internal server error'): string {
  if (isDevOrTest() && err instanceof Error && err.message) {
    return err.message
  }
  return fallback
}

const DB_UNAVAILABLE_CODES = new Set([
  'P1001', // Can't reach database server
  'P1002', // Database server reached but timed out
  'P1008', // Operations timed out
  'P1017', // Server has closed the connection
  'P2024', // Timed out fetching a new connection from the connection pool
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
])

const DB_UNAVAILABLE_MESSAGE_RE =
  /can't reach database server|connection terminated unexpectedly|server has closed the connection|connection pool|timed out fetching a new connection/i

/**
 * Returns true when an error (or its nested cause) represents a database
 * connectivity/outage failure rather than a bug or bad request.
 */
export function isDatabaseUnavailableError(err: unknown): boolean {
  let current: any = err
  for (let depth = 0; current && depth < 4; depth++) {
    if (current?.name === 'PrismaClientInitializationError') return true
    if (typeof current?.code === 'string' && DB_UNAVAILABLE_CODES.has(current.code)) return true
    if (typeof current?.message === 'string' && DB_UNAVAILABLE_MESSAGE_RE.test(current.message)) return true
    current = current?.cause
  }
  return false
}

/**
 * Sends a standardized 500 Internal Server Error response, or 503 with
 * Retry-After when the database is unavailable. Fails closed outside dev/test.
 */
export function sendInternalError(
  res: Response,
  err: unknown,
  fallback = 'Internal server error'
): Response {
  if (isDatabaseUnavailableError(err)) {
    console.error('[Database Unavailable]:', err)
    res.setHeader('Retry-After', '5')
    return res.status(503).json({
      ok: false,
      error: 'Database temporarily unavailable. Please retry shortly.',
    })
  }
  console.error('[Internal Error]:', err)
  return res.status(500).json({
    ok: false,
    error: safeErrorMessage(err, fallback),
  })
}
