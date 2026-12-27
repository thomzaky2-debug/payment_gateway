import React, { useEffect, useState } from 'react'
import { subscribeConnection, isOffline } from '../services/connectivity'

/**
 * A quiet strip that appears only when the app cannot reach the gateway.
 * It never blocks the page: whatever the merchant was looking at stays on
 * screen while the app retries with backoff.
 */
export function ConnectionBanner({ isRtl }: { isRtl: boolean }) {
  const [offline, setOffline] = useState(isOffline())
  const [justRecovered, setJustRecovered] = useState(false)

  useEffect(() => {
    let wasOffline = isOffline()
    return subscribeConnection((next) => {
      setOffline(next)
      if (wasOffline && !next) {
        setJustRecovered(true)
        window.setTimeout(() => setJustRecovered(false), 3000)
      }
      wasOffline = next
    })
  }, [])

  if (!offline && !justRecovered) return null

  const recovering = !offline && justRecovered
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '10px',
        padding: '8px 14px',
        fontSize: '12.5px',
        fontWeight: 700,
        color: recovering ? '#065f46' : '#78350f',
        backgroundColor: recovering ? '#d1fae5' : '#fef3c7',
        borderBottom: `1px solid ${recovering ? '#6ee7b7' : '#fcd34d'}`,
      }}
    >
      {recovering ? (
        isRtl ? 'تم استعادة الاتصال — البيانات محدّثة الآن.' : 'Reconnected — your data is live again.'
      ) : (
        <>
          <span
            style={{
              width: '9px',
              height: '9px',
              borderRadius: '50%',
              backgroundColor: '#d97706',
              animation: 'pulseGreen 1.4s ease-in-out infinite',
            }}
          />
          {isRtl
            ? 'انقطع الاتصال بالخادم. بنحاول تاني — الصفحة زي ما هي وبياناتك محفوظة.'
            : 'Cannot reach the server. Retrying — this page keeps the data it already loaded.'}
        </>
      )}
    </div>
  )
}
