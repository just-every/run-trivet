import { money } from '../adbuy/review.ts'
import type { Report } from '../model.ts'
import { lineOf } from './year.ts'

type Line = ReturnType<typeof lineOf>
export const amount = (micros: number, currency: string) => micros < 0 ? 'minus '+money(-micros,currency) : money(micros,currency)

/** The figures a person agrees to when an agent saves months: what the campaigns cost and what the sales records say. */
export function figures(lines: Line[], records: number, currency: string): string[] {
  const sum = (key: 'spendMicros'|'accountMicros'|'qualified'|'won') => lines.reduce((total,line) => total+line[key],0)
  const received = new Map<string,number>(), withheld = lines.reduce((total,line) => total+line.withheld.length,0)
  for (const line of lines) for (const {currency:code,micros} of line.received) received.set(code,(received.get(code) ?? 0)+micros)
  const spend = sum('spendMicros'), missing = lines.some(line => line.incompleteSpend)
  // A line holds 0 for a currency also when no record names an amount, so a 0 is not shown as a sum.
  const net = [...received].filter(([,micros]) => micros).map(([code,micros]) => amount(micros,code)).join(' and ')
  return ['Account spend: '+amount(sum('accountMicros'),currency),
    'Spend in the campaign rows: '+(!missing ? amount(spend,currency) : spend ? amount(spend,currency)+', with costs missing' : 'costs missing'),
    ...records ? [`Sales rows read: ${records}. Counted: ${sum('qualified')} qualified and ${sum('won')} won`,
      'Received less refunds: '+(net || 'nothing left over, or no amount in the records'),
      ...withheld ? [`Not counted, because they are missing, unreadable or in dispute: ${withheld} sales figures`] : []] : ['No usable sales records']]
}
export const reportFigures = (report: Report) => figures([lineOf(report)],report.evidence.matches.length,report.period.currency)
/** What a month says now beside what it says after the yes. */
export const beside = (title: string, before: string[], after: string[]) => [title,'','Before',...before,'','After',...after].join('\n')
