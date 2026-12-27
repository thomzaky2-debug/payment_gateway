/**
 * Connection state for the merchant app.
 *
 * The rule: only a real 401 means "signed out". A network failure or a 503 from
 * the gateway means "the server is having a moment" — keep what is on screen,
 * say so, and keep retrying.
 */
type Listener = (offline: boolean) => void

const listeners = new Set<Listener>()
let offline = false
let retryTimer: ReturnType<typeof setTimeout> | null = null
let attempt = 0
let probe: (() => Promise<unknown>) | null = null

const BACKOFF_MS = [2000, 4000, 8000, 15000, 30000]

function emit() {
  for (const listener of listeners) listener(offline)
}

function scheduleRetry() {
  if (retryTimer) return
  const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]
  attempt += 1
  retryTimer = setTimeout(async () => {
    retryTimer = null
    // The probe can be registered after the first failure; wait for it rather
    // than dropping the retry chain on the floor.
    if (!probe) {
      scheduleRetry()
      return
    }
    try {
      await probe()
      markOnline()
    } catch (error) {
      if (!isConnectionFailure(error)) {
        // The server answered — it is up, the answer was just a refusal.
        markOnline()
        return
      }
      scheduleRetry()
    }
  }, delay)
}

/** Registers the call used to test whether the server is back. */
export function setReconnectProbe(fn: () => Promise<unknown>) {
  probe = fn
}

export function isOffline(): boolean {
  return offline
}

export function markOffline() {
  if (offline) return
  offline = true
  attempt = 0
  emit()
  scheduleRetry()
}

export function markOnline() {
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  attempt = 0
  if (!offline) return
  offline = false
  emit()
}

export function subscribeConnection(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function looksLikeHtmlOrText(response: any): boolean {
  const contentType = String(response?.headers?.['content-type'] || '').toLowerCase()
  if (contentType) return !contentType.includes('json')
  // No content-type: treat a plain string body (proxy error page) as not-JSON.
  return typeof response?.data === 'string'
}

/**
 * True when an error means "server unreachable", not "you are signed out".
 *
 * 502/503/504 are the honest gateway answers. A 5xx with a non-JSON body is a
 * proxy or host in front of the API failing to reach it (Vite preview answers
 * `500 text/plain` when its upstream is down) — same situation, different code.
 * A 5xx that carries the API's own JSON error body is a bug in a route, not an
 * outage, so it does not raise the banner.
 */
export function isConnectionFailure(error: any): boolean {
  if (!error) return false
  const response = error?.response
  const status = response?.status
  if (!status) return true // no response at all: network failure, timeout, DNS
  if (status === 502 || status === 503 || status === 504) return true
  if (status >= 500) return looksLikeHtmlOrText(response)
  return false
}
