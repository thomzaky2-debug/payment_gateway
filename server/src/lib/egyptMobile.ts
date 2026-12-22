export function normalizeEgyptMobile(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 32) return null
  const digits = value.trim().replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) & 15))
    .replace(/[ -]/g, '')
  const match = /^(?:0|\+20|0020|20)(1[0125][0-9]{8})$/.exec(digits)
  return match ? `0${match[1]}` : null
}
