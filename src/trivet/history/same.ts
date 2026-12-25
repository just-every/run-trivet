import { parseCsv } from '../csv.ts'
import { knownColumn } from '../evidence/source.ts'
import type { Submission } from '../model.ts'
import { columnNames, headings, historyColumn } from './rows.ts'

/** What Trivet reads of a file. A column it ignores, such as Meta's delivery status, and the order of rows and columns do not make other figures. */
function content(csv: string, start: number, names: string[], reads: (name: string) => boolean) {
  const kept = names.flatMap((name,i) => reads(name) ? [[name,i] as const] : []).sort(([a],[b]) => a < b ? -1 : 1)
  return JSON.stringify([kept.map(([name]) => name),parseCsv(csv).slice(start+1).map(cells => JSON.stringify(kept.map(([,i]) => cells[i]))).sort()])
}
const read = {
  historyCsv(csv: string) {
    const table = parseCsv(csv), start = headings(table,'campaign id')
    return content(csv,start,columnNames(table[start] ?? []).names,historyColumn)
  },
  evidenceCsv(csv: string) { return content(csv,0,(parseCsv(csv)[0] ?? []).map(cell => cell.trim()),knownColumn) },
}

/** The day a file was downloaded does not make it a different file. */
export const same = (a: Submission, b: Submission) =>
  (['controlMicros','currency','timeZone','windowDays','qualification'] as const).every(key => a[key] === b[key])
  && (['historyCsv','evidenceCsv'] as const).every(key => a[key] === b[key] || read[key](a[key]) === read[key](b[key]))
