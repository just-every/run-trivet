import { money } from '../adbuy/review.ts'
import { stagesOf } from '../evidence/source.ts'
import { completeSum, type Report } from '../model.ts'
import { lineOf, rowsOf } from './year.ts'

type Shown = {line: ReturnType<typeof lineOf>} & ReturnType<typeof rowsOf>
export const amount = (micros: number, currency: string) => micros < 0 ? 'minus '+money(-micros,currency) : money(micros,currency)

// An empty month contributes no evidence of a zero when another month has an incomplete receipt.
export function receivedSoFar(months: Shown[]) {
  const pending = months.some(({line}) => line.pendingReceipts), received = new Map<string,number>()
  for (const {line,paidIn} of months) for (const {currency,micros} of line.received) {
    if (micros === null || (pending && !micros && !paidIn.has(currency))) continue
    received.set(currency,(received.get(currency) ?? 0)+micros)
  }
  return {received,pending}
}

/** The figures a person agrees to when an agent saves months: what the campaigns cost and what the sales records say.
 * A row of the sales file can count in several months and is still one row. */
export function figures(months: Shown[], currency: string, stages: ReturnType<typeof stagesOf>): string[] {
  const lines = months.map(({line}) => line), sum = (key: 'spendMicros'|'accountMicros') => lines.reduce((total,line) => total+line[key],0)
  const {received,pending} = receivedSoFar(months), read = new Set<number>(), undecided = new Set<number>(), withheld = new Set<string>()
  for (const {line,rows,uncounted} of months) {
    for (const row of rows) read.add(row)
    for (const row of uncounted) undecided.add(row)
    for (const item of line.withheld) withheld.add(JSON.stringify(item))
  }
  const spend = sum('spendMicros'), missing = lines.some(line => line.incompleteSpend)
  const reached = (stage: 'qualified'|'won') => {
    const count = stages[stage] ? completeSum(lines.map(line => line[stage])) : null
    return count === null ? stage+' not known, because the sales file has no column for it' : count+' '+stage
  }
  // A pending receipt leaves only counted amounts, including an explicitly measured zero.
  const net = [...received].filter(([,micros]) => micros || pending).map(([code,micros]) => amount(micros,code)).join(' and ')
  return ['Account spend: '+amount(sum('accountMicros'),currency),
    'Spend in the campaign rows: '+(!missing ? amount(spend,currency) : spend ? amount(spend,currency)+', with costs missing' : 'costs missing'),
    ...read.size ? [`Sales rows read: ${read.size}. Counted: ${reached('qualified')} and ${reached('won')}`,
      ...undecided.size ? [`Sales rows with a stage or booked value nobody can count, because a date is unreadable or the contact or deal ID is missing: ${undecided.size}`] : [],
      'Received less refunds: '+(pending ? (net ? net+' counted so far' : 'unknown') : net || 'nothing left over, or no amount in the records'),
      ...withheld.size ? [`Not counted, because they are missing, unreadable or in dispute: ${withheld.size} sales figures`] : []] : ['No usable sales records']]
}
/** The figures of one saved or proposed comparison and the sales file it reads. */
export const reportFigures = (report: Report, evidenceCsv: string) =>
  figures([{line:lineOf(report),...rowsOf(report)}],report.period.currency,stagesOf(evidenceCsv))
/** What a month says now beside what it says after the yes. */
export const beside = (title: string, before: string[], after: string[]) => [title,'','Before',...before,'','After',...after].join('\n')
