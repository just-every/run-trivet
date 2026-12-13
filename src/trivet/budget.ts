import { proposal } from './budget/proposal.ts'
import { allocate } from './budget/allocate.ts'
import { balance } from './budget/balance.ts'
import { plan } from './budget/plan.ts'
import { readState, receipt } from './budget/state.ts'
import { reconcileBoost, stumpBoost, suggestBoost } from './budget/stump.ts'
import { date, integer, InvalidBudget, object, oneOf, text } from './budget/validate.ts'

const operations = {
  plan: ['asOf', 'staleAfterDays'],
  allocate: ['expectedRevision', 'changes', 'limits'],
  suggestBoost: ['expectedRevision', 'account', 'promotion', 'requestedMicros'],
  reconcileBoost: ['expectedRevision', 'account', 'promotion', 'receipt'],
}

export function runBudget(input: unknown): unknown {
  try {
    const v = object(input, ['op', 'proposal', 'state', ...Object.values(operations).flat()])
    if (v.op === 'propose') {
      object(v, ['op','proposal'])
      return {ok:true, proposal:proposal(v.proposal)}
    }
    const op = oneOf(v.op, ['plan', 'allocate', 'suggestBoost', 'reconcileBoost'], 'op')
    object(v, ['op', 'state', ...operations[op]])
    const state = readState(v.state)
    if (op === 'plan') {
      return { ok: true, ...plan(state, date(v.asOf, 'asOf'), integer(v.staleAfterDays, 'staleAfterDays')) }
    }
    const expected = integer(v.expectedRevision, 'expectedRevision')
    const current = balance(state)
    if (op === 'allocate') return allocate(state, current, expected, v.changes, v.limits)

    const target = stumpBoost(state, text(v.account, 'account'), text(v.promotion, 'promotion'))
    if (op === 'reconcileBoost') return reconcileBoost(state, current, expected, target, receipt(v.receipt))
    const requested = integer(v.requestedMicros, 'requestedMicros')
    if (expected !== state.revision) return { ok: false, error: 'revision_conflict', balance: current }
    return suggestBoost(state, current, target, requested)
  } catch (error) {
    if (!(error instanceof InvalidBudget)) throw error
    return { ok: false, error: 'invalid_input', message: error.message }
  }
}
