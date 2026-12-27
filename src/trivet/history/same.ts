import { parseCsv } from '../csv.ts'
import { cohortDates } from '../decision/reasons.ts'
import { balances } from '../evidence/owed.ts'
import { withoutAd } from '../evidence/reconcile.ts'
import { scope } from '../evidence/scope.ts'
import { knownColumn, micros, readSource, stagesOf } from '../evidence/source.ts'
import type { Report, Submission } from '../model.ts'
import { reconcile } from '../store.ts'

const listed = <T>(rows: T[]) => rows.map(row => JSON.stringify(row)).sort()

/** What the ads cost and brought by the network's own count. Which rows of the file say so makes no difference. */
const spent = ({history}: Report) => JSON.stringify([history.spend,history.incompleteSpend,history.days,listed(history.campaigns.map(({rows:_rows,...campaign}) => campaign))])

/** What the sales came to, and every amount and lead that is held back. */
const earned = ({evidence,campaigns}: Report) => JSON.stringify([listed(campaigns.map(({campaign,returnOnSpend}) => [campaign,returnOnSpend])),
  listed(evidence.attributed),listed(evidence.unresolved),!!evidence.noPayments,
  // Whether no ad brought a customer, or which one it was although the month cannot credit it, changes no total.
  listed(evidence.matches.flatMap(({names,campaign,reason,currency,qualified,won,booked,net}) => names || withoutAd({campaign,reason}) ? [{names:names ?? 'none',currency,qualified,won,booked,net}] : [])),
  ...[evidence.exceptions ?? [],evidence.withheldQualified ?? []].map(held => listed(held.map(({rows:_rows,...item}) => item)))])

/** The sales rows of customers who wrote in this month, as Trivet reads them: 580 is 580.00. Trivet keeps every column of the file,
 * so one that is gone or changed is a change, also when no figure reads it. */
function sold(input: Submission) {
  const table = parseCsv(input.evidenceCsv), names = (table[0] ?? []).map(cell => cell.trim())
  const others = names.flatMap((name,i) => name && !knownColumn(name) ? [[name,i] as const] : []).sort(([a],[b]) => a < b ? -1 : 1)
  const rows = scope(readSource(table).rows,input).filter(row => row.cohort !== 'outside').map(({source:{row,...source}}) =>
    [{...source,booked:micros(source.booked) ?? source.booked,amount:micros(source.amount) ?? source.amount},others.map(([,i]) => table[row-1][i])])
  return JSON.stringify([stagesOf(input.evidenceCsv),rows.length ? others.map(([name]) => name) : [],listed(rows)])
}

/** What the same files say on a later day: a payment dated after the first day counts by then, and the time to become a qualified lead can be over. */
export function later(saved: Submission, sent: Submission) {
  if (sent.asOf <= saved.asOf) return {}
  const now = reconcile({...saved,asOf:sent.asOf}), before = reconcile(saved)
  return {figures:earned(now) !== earned(before),finished:cohortDates(before.period).immature && !cohortDates(now.period).immature}
}

/** A receipt can now settle an order without changing the total for its ad.
 * Compare what remains due, regardless of which copy of the receipt was counted. */
function due(report: Report) {
  const {owed, uncertain} = balances(report)
  return JSON.stringify([owed && listed([...owed]), listed([...uncertain])])
}

/** Whether an earlier Trivet read these files otherwise than this one does. A month it saved is then brought up to date like one with new sales. */
export function readOtherwise(saved: Submission, report: Report) {
  const now = reconcile(saved)
  return spent(now) !== spent(report) || earned(now) !== earned(report) || due(now) !== due(report)
}

/** Whether both files say the same of this month. The day they were downloaded, the order of rows and columns and how a number is
 * written do not matter. Both are read as of the day of the first. */
export function same(a: Submission, b: Submission) {
  if (!(['controlMicros','currency','timeZone','windowDays','qualification'] as const).every(key => a[key] === b[key])) return false
  if (a.historyCsv === b.historyCsv && a.evidenceCsv === b.evidenceCsv && JSON.stringify(a.sheet) === JSON.stringify(b.sheet)) return true
  if (sold(a) !== sold(b)) return false
  const one = reconcile(a), other = reconcile({...b,asOf:a.asOf,extracted:a.extracted})
  return spent(one) === spent(other) && earned(one) === earned(other)
}
