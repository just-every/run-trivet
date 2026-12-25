import { parseCsv } from '../csv.ts'
import { cohortDates } from '../decision/reasons.ts'
import type { Report, Submission } from '../model.ts'
import { reconcile } from '../store.ts'
import { columnNames, headings, historyColumn } from './rows.ts'

const by = <T>(key: (row: T) => string) => (a: T, b: T) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0
const columns = (names: string[], reads: (name: string) => boolean) => names.flatMap((name,i) => reads(name) ? [[name,i] as const] : []).sort(by(([name]) => name))
const read = {
  historyCsv(csv: string) {
    // A column that Trivet ignores, such as Meta's delivery status, makes no other figures.
    const table = parseCsv(csv), start = headings(table,'campaign id'), {names} = columnNames(table[start] ?? []), kept = columns(names,historyColumn)
    // The newest day can stand first in one download and last in the next. Two rows of one campaign and day stay in their order.
    const when = ['campaign id','day','date','month','reporting starts','reporting ends'].map(name => names.indexOf(name)).filter(i => i >= 0)
    return JSON.stringify([kept.map(([name]) => name),table.slice(start+1).sort(by(cells => JSON.stringify(when.map(i => cells[i])))).map(cells => kept.map(([,i]) => cells[i]))])
  },
  evidenceCsv(csv: string) {
    // Trivet keeps every column of the sales file, so one that is gone or changed is a change, also when no figure reads it.
    const table = parseCsv(csv), kept = columns((table[0] ?? []).map(cell => cell.trim()),() => true)
    return JSON.stringify([kept.map(([name]) => name),table.slice(1).map(cells => JSON.stringify(kept.map(([,i]) => cells[i]))).sort()])
  },
}

/** What the same files say on a later day: a payment dated after the first day counts by then, and the time to become a qualified lead can be over. */
export function later(saved: Submission, sent: Submission) {
  if (sent.asOf <= saved.asOf) return {}
  const now = reconcile({...saved,asOf:sent.asOf}), before = reconcile(saved)
  const says = ({evidence}: Report) => JSON.stringify([evidence.attributed,evidence.unresolved])
  return {figures:says(now) !== says(before),finished:cohortDates(before.period).immature && !cohortDates(now.period).immature}
}

/** The day a file was downloaded and the order of its rows and columns do not make it a different file. */
export const same = (a: Submission, b: Submission) =>
  (['controlMicros','currency','timeZone','windowDays','qualification'] as const).every(key => a[key] === b[key])
  && (['historyCsv','evidenceCsv'] as const).every(key => a[key] === b[key] || read[key](a[key]) === read[key](b[key]))
