import type { Submission } from './model.ts'

function date(value: string) {
  return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
}

export function submission(values: Record<string, unknown>): Submission {
  function field(key: string, max = 120) {
    const value = values[key]
    if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
      throw Error('Supply ' + key + ' within ' + max + ' characters.')
    }
    return value.trim()
  }
  const account = field('account').replaceAll('-', '')
  if (!/^\d{1,32}$/.test(account)) throw Error('Use the numeric Google Ads customer ID.')
  const month = field('month')
  const currency = field('currency').toUpperCase()
  const timeZone = field('timeZone')
  const extracted = field('extracted'), asOf = field('asOf')
  const windowDays = Number(values.windowDays)
  const controlMicros = Number(values.controlMicros)
  if (!date(month + '-01') || !date(extracted) || !date(asOf) || asOf.slice(0,7) <= month ||
      extracted.slice(0,7) <= month || extracted > asOf || asOf > new Date().toISOString().slice(0,10))
    throw Error('Choose a closed month and dated sources through the as-of date.')
  if (!/^[A-Z]{3}$/.test(currency)) throw Error('Use a three-letter currency code.')
  try { new Intl.DateTimeFormat('en', { timeZone }) } catch { throw Error('Use an IANA time zone such as America/New_York.') }
  if (!Number.isSafeInteger(windowDays) || windowDays < 1 || windowDays > 3650) throw Error('Choose an attribution window of 1 to 3650 days.')
  if (!Number.isSafeInteger(controlMicros) || controlMicros < 0 || typeof values.controlMicros !== 'number') throw Error('Supply the account spend total.')
  const historyCsv = field('historyCsv', 350000), evidenceCsv = field('evidenceCsv', 350000)
  const qualification = field('qualification', 300)
  return { account, month, timeZone, currency, windowDays, qualification, extracted, asOf, controlMicros, historyCsv, evidenceCsv }
}
