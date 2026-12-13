import { parseCsv } from './csv.ts'
import { reconcileRows } from './evidence/reconcile.ts'
import { removeRows, writeRows } from './evidence/source.ts'
import type { ErasureTarget } from './evidence/source.ts'
import type { Evidence, History, Submission } from './model.ts'

export type { ErasureTarget } from './evidence/source.ts'

// The cohort uses interaction month and an inclusive qualification window.
// Dated wins and cash use the as-of cutoff. Currency-neutral counts use the
// report currency bucket. Foreign money uses native unresolved buckets.
export function evidence(input: Submission, history: History): Evidence {
  return reconcileRows(input, history, parseCsv(input.evidenceCsv))
}

// Return the surviving source and its report together for the caller to persist.
export function eraseEvidence(input: Submission, history: History, target: ErasureTarget): {
  submission: Submission
  evidence: Evidence
} {
  const rows = removeRows(parseCsv(input.evidenceCsv), target)
  const submission = { ...input, evidenceCsv: writeRows(rows) }
  return { submission, evidence: reconcileRows(submission, history, rows) }
}
