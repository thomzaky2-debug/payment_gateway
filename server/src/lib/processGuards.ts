import fs from 'node:fs'
import path from 'node:path'
import { db } from '../db.js'

/**
 * Process-level guards.
 *
 * An unhandled promise rejection is a bug, not a reason to stop taking payments:
 * we log it loudly, keep the process alive, and record it where an operator will
 * see it (a durable file plus the audit log the admin portal reads).
 *
 * `uncaughtException` is deliberately NOT handled here. Once an exception has
 * escaped every handler the process may be in a half-written state (open
 * transactions, partially applied settlement), and continuing could double-credit
 * or lose money. Letting it exit and restart from a clean state is the safer
 * failure mode for a payment gateway.
 */

let installed = false
let lastAlertAt = 0
const ALERT_COOLDOWN_MS = 60_000

function logFilePath(): string {
  const dir = process.env.LOG_DIR || path.resolve(process.cwd(), 'logs')
  return path.join(dir, 'process-errors.log')
}

function writeDurable(entry: Record<string, unknown>) {
  try {
    const file = logFilePath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, JSON.stringify(entry) + '\n', 'utf8')
  } catch (err) {
    console.error('[process-guard] Could not write the error log file:', err)
  }
}

async function recordInAuditLog(detail: string) {
  // One alert a minute is enough to notice a problem without flooding the log.
  const now = Date.now()
  if (now - lastAlertAt < ALERT_COOLDOWN_MS) return
  lastAlertAt = now
  try {
    await db.auditLog.create({
      data: {
        action: 'PROCESS_UNHANDLED_REJECTION',
        details: detail.slice(0, 4000),
      },
    })
  } catch (err) {
    console.error('[process-guard] Could not record the rejection in the audit log:', err)
  }
}

export function installProcessGuards(): void {
  if (installed) return
  installed = true

  process.on('unhandledRejection', (reason: unknown, promise: unknown) => {
    const err = reason instanceof Error ? reason : new Error(String(reason))
    const entry = {
      at: new Date().toISOString(),
      kind: 'unhandledRejection',
      message: err.message,
      stack: err.stack || null,
      // Enough to tell a worker cycle from a request path when the same bug
      // shows up twice.
      pid: process.pid,
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      promise: String(promise).slice(0, 200),
    }
    console.error('[process-guard] Unhandled promise rejection (process kept alive):', entry.message, '\n', entry.stack)
    writeDurable(entry)
    void recordInAuditLog(
      `Unhandled promise rejection at ${entry.at}: ${err.message}\n${err.stack || ''}`
    ).catch(() => undefined)
  })

  process.on('warning', (warning) => {
    if (warning.name === 'MaxListenersExceededWarning' || warning.name === 'DeprecationWarning') {
      console.warn(`[process-guard] ${warning.name}: ${warning.message}`)
    }
  })
}
