import type { Attempt, Evidence, Json, Readback, Receipt } from './types.ts'
import { observationOf, scopeOf } from './input.ts'
import { matches } from './plan.ts'
import { kinds, nativeId, object, oneOf, str } from './validate.ts'

type Correlation = Pick<Attempt, 'requestId' | 'scope' | 'key' | 'kind' | 'target' | 'parent' | 'desired'>

export function receiptOf(value: Json | undefined): Receipt {
  const row = object(value, 'receipt', ['state', 'providerRequestId', 'resourceId', 'detail'])
  const receipt: Receipt = { state: oneOf(row.state, ['accepted', 'rejected', 'unknown'], 'receipt state') }
  if (row.providerRequestId !== undefined) receipt.providerRequestId = str(row.providerRequestId, 'provider request ID')
  if (row.resourceId !== undefined) receipt.resourceId = str(row.resourceId, 'receipt resource ID')
  if (row.detail !== undefined) receipt.detail = str(row.detail, 'receipt detail')
  return receipt
}

export function evidenceOf(value: Json | undefined): Evidence {
  const row = object(value, 'readback evidence', ['requestId', 'state', 'detail', 'evidenceId', 'providerRequestId', 'observation'])
  const requestId = str(row.requestId, 'evidence request ID')
  const state = oneOf(row.state, ['applied', 'unapplied', 'unknown'], 'evidence state')
  if (state === 'unknown') return { requestId, state, detail: str(row.detail, 'unknown detail') }
  const evidenceId = str(row.evidenceId, 'evidence ID')
  const correlation = row.providerRequestId === undefined ? {} :
    { providerRequestId: str(row.providerRequestId, 'evidence provider request ID') }
  return state === 'unapplied' ? { requestId, state, evidenceId, ...correlation } :
    { requestId, state, evidenceId, ...correlation, observation: observationOf(row.observation) }
}

export function correlationOf(value: Json | undefined): Correlation {
  const row = object(value, 'attempt')
  return {
    requestId: str(row.requestId, 'attempt request ID'),
    scope: scopeOf(object(row.scope, 'attempt scope')),
    key: str(row.key, 'attempt key'),
    kind: oneOf(row.kind, kinds, 'attempt kind'),
    target: row.target === null ? null : str(row.target, 'attempt target'),
    parent: row.parent === null ? null : str(row.parent, 'attempt parent'),
    desired: object(row.desired, 'attempt desired values'),
  }
}

export function reconcile(attempt: Correlation, evidence: Evidence, receipt?: Receipt): Readback {
  if (evidence.requestId !== attempt.requestId) return { state: 'unknown', detail: 'Evidence belongs to a different request' }
  if (evidence.state === 'unknown') return { state: 'unknown', detail: evidence.detail }
  if (receipt?.providerRequestId && evidence.providerRequestId !== receipt.providerRequestId) {
    return { state: 'unknown', detail: 'Provider request reference differs' }
  }
  if (evidence.state === 'unapplied') {
    if (receipt?.state === 'accepted' || receipt?.resourceId) {
      return { state: 'unknown', detail: 'Receipt and unapplied evidence disagree' }
    }
    return { state: 'unapplied', evidenceId: evidence.evidenceId }
  }

  const observed = evidence.observation
  const target = nativeId(attempt.scope, attempt.kind, observed.target)
  const expected = attempt.target ?? receipt?.resourceId
  if (receipt?.state === 'rejected' || (expected && target !== expected) ||
    (receipt?.resourceId && target !== receipt.resourceId) || observed.key !== attempt.key ||
    observed.parent !== attempt.parent || !matches(observed, attempt.desired)) {
    return { state: 'unknown', detail: 'Observed resource or values differ from the attempt', observation: observed }
  }
  return { state: 'applied', evidenceId: evidence.evidenceId, observation: observed }
}
