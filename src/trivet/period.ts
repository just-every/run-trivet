import { accountId } from './account.ts'
import { asCommas } from './semicolons.ts'
import { PlainError, TooLarge } from './source-error.ts'
import type { Submission } from './model.ts'

/** One CSV of one closed month. The comparison made from it must still fit in one stored row, see checkSize. */
export const csvLimit = 1_000_000

function date(value: string) {
  return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
}

export function submission(values: Record<string, unknown>): Submission {
  function field(key: string, max = 120) {
    const value = values[key]
    if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
      throw new (max === csvLimit && typeof value === 'string' && value.length > max ? TooLarge : PlainError)('Supply ' + key + ' within ' + max + ' characters.')
    }
    return value.trim()
  }
  const account = accountId(field('account'))
  const month = field('month')
  const currency = field('currency').toUpperCase()
  const timeZone = field('timeZone')
  const extracted = field('extracted'), asOf = field('asOf')
  const windowDays = Number(values.windowDays)
  const controlMicros = Number(values.controlMicros)
  if (!date(month + '-01') || !date(extracted) || !date(asOf) || extracted.slice(0,7) <= month)
    throw new PlainError('Choose a closed month and dated sources through the as-of date.')
  if (extracted > asOf || asOf > new Date().toISOString().slice(0,10))
    throw new PlainError('asOf is the day the sales records were taken. Choose a day from the extracted date through today.')
  if (!/^[A-Z]{3}$/.test(currency)) throw new PlainError('Use a three-letter currency code.')
  try { new Intl.DateTimeFormat('en', { timeZone }) } catch { throw new PlainError('Use an IANA time zone such as America/New_York.') }
  if (!Number.isSafeInteger(windowDays) || windowDays < 1 || windowDays > 3650) throw new PlainError('Choose an attribution window of 1 to 3650 days.')
  if (!Number.isSafeInteger(controlMicros) || controlMicros < 0 || typeof values.controlMicros !== 'number') throw new PlainError('Supply the account spend total.')
  const file = (source: 'historyCsv'|'evidenceCsv') => asCommas(field(source, csvLimit), source)
  const historyCsv = file('historyCsv'), evidenceCsv = file('evidenceCsv')
  const qualification = field('qualification', 300)
  return { account, month, timeZone, currency, windowDays, qualification, extracted, asOf, controlMicros, historyCsv, evidenceCsv }
}
