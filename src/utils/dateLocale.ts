/**
 * One rule for date and time formatting: the active language decides the
 * locale, never the browser's own default.
 *
 * Without this, the Arabic interface renders "Dec 27, 2026" and "AM" because
 * `toLocaleDateString([])` falls back to the machine locale. Arabic uses the
 * same 'ar-EG' locale the other merchant pages already pass, so the product has
 * one Arabic date convention instead of two.
 *
 * Formatting only. Nothing here changes a stored timestamp or a comparison.
 */
export function dateLocale(isRtl: boolean): string {
  return isRtl ? 'ar-EG' : 'en-US';
}
