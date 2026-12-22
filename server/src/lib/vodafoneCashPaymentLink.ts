export function parseVodafoneCashPaymentLink(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null
  const link = value.trim()
  if (!/^https?:\/\/vf\.eg\/vfcash\?[^\s#\\]+$/i.test(link)) return null
  const url = new URL(link)
  const params = [...url.searchParams]
  const qrId = url.searchParams.get('qrId')
  if (params.length !== 2 || url.searchParams.get('id') !== 'mt' ||
      !qrId || !/^[A-Za-z0-9_-]{1,128}$/.test(qrId)) return null
  return `https://vf.eg/vfcash?id=mt&qrId=${qrId}`
}
