import type { Request, Response, NextFunction } from 'express'

// Reject NUL (\x00) and C0/DEL control characters while allowing tab, LF, CR.
const DISALLOWED_CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const RAW_ENCODED_CONTROL_RE = /%(?:0[0-8bcef]|1[0-9a-f]|7f)/i

export function containsDisallowedControlChar(value: unknown, depth = 0): boolean {
  if (depth > 16) return false
  if (typeof value === 'string') {
    return DISALLOWED_CONTROL_CHAR_RE.test(value)
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsDisallowedControlChar(item, depth + 1))
  }
  if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (DISALLOWED_CONTROL_CHAR_RE.test(key)) return true
      if (containsDisallowedControlChar(entry, depth + 1)) return true
    }
  }
  return false
}

function reject(res: Response) {
  return res.status(400).json({
    ok: false,
    error: 'Request contains invalid control characters.',
  })
}

export function rejectControlChars(req: Request, res: Response, next: NextFunction) {
  const rawUrl = req.originalUrl || ''
  if (RAW_ENCODED_CONTROL_RE.test(rawUrl) || DISALLOWED_CONTROL_CHAR_RE.test(rawUrl)) {
    return reject(res)
  }
  try {
    const decodedUrl = decodeURIComponent(rawUrl)
    if (DISALLOWED_CONTROL_CHAR_RE.test(decodedUrl)) {
      return reject(res)
    }
  } catch {
    return reject(res)
  }

  if (
    containsDisallowedControlChar(req.path) ||
    containsDisallowedControlChar(req.query) ||
    containsDisallowedControlChar(req.body)
  ) {
    return reject(res)
  }

  return next()
}
