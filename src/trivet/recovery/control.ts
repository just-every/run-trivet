import { diagnose, healthyDestination } from './diagnosis.ts'
import type { Job, Request } from './input.ts'
import { latest, sameTarget } from './observations.ts'
import type { Observation } from './observations.ts'

function desiredValue(job: Job, request: Request, current: Observation, incident: ReturnType<typeof diagnose>) {
  switch (request.action) {
    case 'pause':
      return current.kind === 'campaign' && current.value === 'enabled' &&
        incident.campaigns.includes(current.resourceId) ? 'paused' : null
    case 'restore':
      if (!sameTarget(current, job.signal) || !incident.linked || current.value !== incident.signal.value) return null
      if (incident.before?.kind === 'budget') return incident.before.value
      return incident.before?.kind === 'destination' && healthyDestination(incident.before) ? incident.before.value : null
    case 'appeal':
      return current.kind === 'review' && incident.signal.kind === 'review' && sameTarget(current, job.signal) &&
        current.status === 'disapproved' && current.value === incident.signal.value &&
        current.appeal?.decision !== 'pending' && request.correctionEvidence.length > 0 ? 'approved' : null
  }
}

function draft(job: Job, request: Request, at: string) {
  if (at < job.signal.at) return { reason: 'incident-not-yet-observed' }
  const incident = diagnose(job, at)
  if (!incident.verified) return { reason: 'incident-unverified' }

  const { action, target, correctionEvidence } = request
  const cap = job.capabilities.filter(cap => cap.at <= at && cap.action === action && sameTarget(cap, target)).at(-1)
  if (!cap) return { reason: 'support-unconfirmed' }
  if (!cap.supported) return { reason: 'unsupported' }
  const current = latest(job.observations, target, at)
  if (!current) return { reason: 'target-unobserved' }
  const desired = desiredValue(job, request, current, incident)
  if (desired === null) return { reason: 'no-matching-correction' }

  const precondition = { revision: current.revision, value: current.value, campaigns: current.campaigns }
  const evidence = {
    target: current.id, capability: cap.id, correction: correctionEvidence,
    originalChange: incident.linked ? incident.change?.id ?? null : null,
    prior: incident.before?.id ?? null,
  }
  const id = JSON.stringify([job.account, job.id, job.signal.id, action, target, at, precondition, desired, evidence])
  return { control: { id, action, target, plannedAt: at, desired, precondition, evidence } }
}

function readEffect(
  action: Request['action'], desired: string | number, previous: string | number, id: string,
  receipt: NonNullable<Request['receipt']>, row: Observation | null,
) {
  if (receipt.outcome === 'failed') return 'failed'
  if (!row || row.at <= receipt.at) return 'unconfirmed'
  if (action === 'appeal') {
    if (row.kind !== 'review' || row.value !== previous || !row.appeal || row.appeal.id !== receipt.externalId) {
      return 'unconfirmed'
    }
    if (row.appeal.decision === 'pending') return 'pending'
    if (row.appeal.decision === 'rejected') return 'rejected'
    return row.status === 'approved' ? 'verified' : 'unconfirmed'
  }
  if (row.readbackFor !== id || row.value !== desired) return 'unconfirmed'
  if (action === 'pause') return row.kind === 'campaign' && row.effective === 'paused' ? 'verified' : 'unconfirmed'
  return row.kind === 'budget' || (row.kind === 'destination' && healthyDestination(row)) ? 'verified' : 'unconfirmed'
}

export function recover(job: Job, request: Request) {
  const plan = draft(job, request, request.plannedAt)
  const { receipt, target, action } = request
  const readback = latest(job.observations, target, job.asOf)
  if (!plan.control) {
    return { status: receipt ? 'receipt-mismatch' : 'blocked', reason: plan.reason, readback }
  }
  const { control } = plan
  if (receipt) {
    if (receipt.controlId !== control.id) return { status: 'receipt-mismatch', control, readback }
    const status = readEffect(action, control.desired, control.precondition.value, control.id, receipt, readback)
    return { status, control, receipt, readback }
  }
  const refreshed = draft(job, request, job.asOf).control
  const stale = !refreshed || refreshed.desired !== control.desired ||
    JSON.stringify(refreshed.precondition) !== JSON.stringify(control.precondition)
  return { status: stale ? 'stale' : 'ready', control, readback }
}
