import { parseCsv } from './csv.ts'
import { compareSnapshots } from './history/amendments.ts'
import { reconcileHistory } from './history/import.ts'
import type { History, Submission } from './model.ts'

export type { HistorySnapshot } from './history/import.ts'

export function history(input: Submission): History {
  return reconcileHistory(input, parseCsv(input.historyCsv))
}

export function compareHistory(previous: Submission, current: Submission) {
  return compareSnapshots(
    reconcileHistory(previous, parseCsv(previous.historyCsv)),
    reconcileHistory(current, parseCsv(current.historyCsv)),
  )
}
