import { currency } from './state.ts'
import { date, integer, invalid, object, text } from './validate.ts'

/** Money for the month that Trivet does not control: an agency, an ad account, a card. Told to Trivet, not measured by it. */
function outside(value: unknown, month: string) {
  const v = object(value, ['source','through','spentMicros','promisedMicros','limitMicros'])
  const source = text(v.source,'outside.source'), through = date(v.through,'outside.through')
  if (source.length > 200 || source.includes('\0')) invalid('Invalid outside.source')
  const spentMicros = integer(v.spentMicros,'outside.spentMicros')
  // A coming month is told from what is known today, and by then nothing of it is spent.
  if (!through.startsWith(month) && !(through < month && spentMicros === 0))
    invalid('outside.through must be a day in the proposed month, or an earlier day while nothing of that month is spent')
  return {source, through, spentMicros, promisedMicros:integer(v.promisedMicros,'outside.promisedMicros'),
    ...(v.limitMicros === undefined ? {} : {limitMicros:integer(v.limitMicros,'outside.limitMicros')})}
}
export type Outside = ReturnType<typeof outside>

export function proposal(value: unknown) {
  const v = object(value, ['month','newSpendMicros','currency','rationale','revisit','outside'])
  const month = text(v.month,'month')
  date(month + '-01','month')
  const newSpendMicros = integer(v.newSpendMicros,'newSpendMicros')
  const rationale = text(v.rationale,'rationale')
  if (rationale.length > 4000 || rationale.includes('\0')) invalid('Invalid rationale')
  if ((newSpendMicros || v.outside !== undefined) && v.currency === undefined) invalid('Specify the proposed currency')
  return {
    month, newSpendMicros, rationale,
    ...(v.currency === undefined ? {} : {currency:currency(v.currency)}),
    ...(v.revisit === undefined ? {} : {revisit:date(v.revisit,'revisit')}),
    ...(v.outside === undefined ? {} : {outside:outside(v.outside,month)}),
  }
}

export type Proposal = ReturnType<typeof proposal>

export function proposedAmount(p: Pick<Proposal,'newSpendMicros'|'currency'|'outside'>) {
  if (p.newSpendMicros === 0) return p.outside ? 'Nothing beyond what is promised' : 'No new spend'
  if (p.newSpendMicros == null || !p.currency) return 'Amount unavailable'
  const units = String(p.newSpendMicros).padStart(7,'0')
  const fraction = units.slice(-6).replace(/0+$/,'')
  return p.currency + ' ' + units.slice(0,-6) + (fraction ? '.' + fraction : '')
}
