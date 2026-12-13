import { prepare, observationKey } from './change/plan.ts'
import { correlationOf, evidenceOf, receiptOf, reconcile } from './change/readback.ts'
import { json, object, oneOf } from './change/validate.ts'

export { executeChange } from './change/execute.ts'
export type {
  Attempt, ChangeTransport, Evidence, Guard, Journal, Mutation, Observation, Preview, Receipt, Request,
} from './change/types.ts'

export function runChange(input: unknown): unknown {
  try {
    const row = object(json(input), 'change operation')
    const op = oneOf(row.op, ['preview', 'compare', 'readback'], 'operation')
    if (op === 'readback') {
      return reconcile(correlationOf(row.attempt), evidenceOf(row.evidence),
        row.receipt === undefined ? undefined : receiptOf(row.receipt))
    }
    const before = prepare(row.request, row.observations)
    if (op === 'preview') return before
    const current = prepare(row.request, row.current)
    const changed = before.lines.filter((line, index) =>
      observationKey(line.before) !== observationKey(current.lines[index].before)).map(line => line.item.key)
    return { changed, before, current }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Invalid change input' }
  }
}
