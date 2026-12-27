import { dateLocale } from './dateLocale'

/**
 * Locale-aware relative time ("53 seconds ago" / "منذ ٥٣ ثانية").
 * Uses Intl.RelativeTimeFormat so Arabic gets its own grammar and digits
 * instead of an English string with a translated prefix.
 */
export function formatRelativeTime(value: Date | string | number, isRtl: boolean, now: number = Date.now()): string {
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime()
  if (!Number.isFinite(ms)) return isRtl ? 'غير معروف' : 'Unknown'

  const locale = dateLocale(isRtl)
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const diffSeconds = Math.round((ms - now) / 1000)
  const abs = Math.abs(diffSeconds)

  if (abs < 45) return rtf.format(0, 'second')
  if (abs < 90) return rtf.format(diffSeconds, 'second')
  const minutes = Math.round(diffSeconds / 60)
  if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 24) return rtf.format(hours, 'hour')
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 30) return rtf.format(days, 'day')
  const months = Math.round(days / 30)
  if (Math.abs(months) < 12) return rtf.format(months, 'month')
  return rtf.format(Math.round(months / 12), 'year')
}

const DEVICE_LABELS: Record<string, { ar: string; en: string }> = {
  'Unknown browser': { ar: 'متصفح غير معروف', en: 'Unknown browser' },
  'Unknown device': { ar: 'جهاز غير معروف', en: 'Unknown device' },
  'Android device': { ar: 'جهاز أندرويد', en: 'Android device' },
  'Windows device': { ar: 'جهاز ويندوز', en: 'Windows device' },
  'Linux device': { ar: 'جهاز لينكس', en: 'Linux device' },
}

/** Translates the generic device/browser descriptions the server returns; brand names stay as they are. */
export function deviceLabel(value: string | null | undefined, isRtl: boolean): string {
  const raw = (value || '').trim()
  if (!raw) return isRtl ? 'غير معروف' : 'Unknown'
  const known = DEVICE_LABELS[raw]
  return known ? (isRtl ? known.ar : known.en) : raw
}
