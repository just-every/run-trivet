import { currency } from './state.ts'
import { date, integer, invalid, object, text } from './validate.ts'

export function proposal(value: unknown) {
  const v = object(value, ['month','newSpendMicros','currency','rationale','revisit'])
  const month = text(v.month,'month')
  date(month + '-01','month')
  const newSpendMicros = integer(v.newSpendMicros,'newSpendMicros')
  const rationale = text(v.rationale,'rationale')
  if (rationale.length > 4000 || rationale.includes('\0')) invalid('Invalid rationale')
  if (newSpendMicros && v.currency === undefined) invalid('Specify the proposed currency')
  return {
    month, newSpendMicros, rationale,
    ...(v.currency === undefined ? {} : {currency:currency(v.currency)}),
    ...(v.revisit === undefined ? {} : {revisit:date(v.revisit,'revisit')}),
  }
}

export type Proposal = ReturnType<typeof proposal>

export function proposedAmount(p: Pick<Proposal,'newSpendMicros'|'currency'>) {
  if (p.newSpendMicros === 0) return 'No new spend'
  if (p.newSpendMicros == null || !p.currency) return 'Amount unavailable'
  const units = String(p.newSpendMicros).padStart(7,'0')
  const fraction = units.slice(-6).replace(/0+$/,'')
  return p.currency + ' ' + units.slice(0,-6) + (fraction ? '.' + fraction : '')
}
