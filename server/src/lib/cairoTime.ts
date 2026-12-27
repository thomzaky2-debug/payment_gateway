/**
 * Day boundaries in the merchant's timezone.
 *
 * Egypt runs on Africa/Cairo, which is UTC+2 and UTC+3 under the daylight-saving
 * rule the country reinstated in 2023. The server host is usually UTC, so a day
 * computed with the host clock starts two or three hours late: between midnight
 * and 03:00 Cairo the dashboard would count yesterday evening as today while the
 * phone app, which formats in Africa/Cairo, shows the Cairo day.
 *
 * Everything that needs "today" or "the start of a day" goes through here.
 */

const CAIRO_TIME_ZONE = 'Africa/Cairo'

/** Offset of Africa/Cairo from UTC at that instant, in minutes. */
function cairoOffsetMinutes(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: CAIRO_TIME_ZONE,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date)

  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  const asUtc = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour') % 24,
    read('minute'),
    read('second'),
  )
  return Math.round((asUtc - date.getTime()) / 60_000)
}

/** The UTC instant at which the Cairo day containing `now` began. */
export function startOfCairoDay(now: Date = new Date()): Date {
  const offset = cairoOffsetMinutes(now)
  // `now` shifted into Cairo wall-clock time, then floored to midnight.
  const wallClock = new Date(now.getTime() + offset * 60_000)
  const midnightWall = Date.UTC(
    wallClock.getUTCFullYear(),
    wallClock.getUTCMonth(),
    wallClock.getUTCDate(),
  )

  // Re-read the offset at the boundary itself: a DST switch can land inside the
  // day we just computed, and using the old offset would shift the boundary.
  let start = new Date(midnightWall - offset * 60_000)
  const boundaryOffset = cairoOffsetMinutes(start)
  if (boundaryOffset !== offset) {
    start = new Date(midnightWall - boundaryOffset * 60_000)
  }
  return start
}
