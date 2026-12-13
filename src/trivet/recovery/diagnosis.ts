import type { Job } from './input.ts'
import { latest, sameTarget } from './observations.ts'
import type { Observation } from './observations.ts'

export function healthyDestination(row: Extract<Observation, { kind: 'destination' }>) {
  return row.issue === null && row.finalUrl !== null && row.statusCode !== null &&
    row.statusCode >= 200 && row.statusCode < 300
}

export function diagnose(job: Job, at: string) {
  const { signal } = job
  const change = job.change && job.change.at <= at ? job.change : null
  const candidate = change && sameTarget(change, signal) && change.at <= signal.at ? change : null
  const before = latest(job.observations, signal, candidate?.at ?? signal.at, true)
  const observed = latest(job.observations, signal, at)
  const history = job.observations.filter(row => sameTarget(row, signal) &&
    row.at >= (before?.at ?? signal.at) && row.at <= at)
  const campaigns = [...new Set(history.flatMap(row => row.campaigns))].sort()
  const linked = candidate !== null && before !== null && candidate.before === before.value &&
    candidate.after === signal.value && candidate.before !== candidate.after
  switch (signal.kind) {
    case 'budget': {
      const increaseMicros = before?.kind === 'budget' && signal.value > before.value ? signal.value - before.value : null
      return { kind: 'budget-spike', verified: increaseMicros !== null, increaseMicros, change, linked, before, signal, observed, campaigns }
    }
    case 'destination': {
      const failed = signal.issue !== null || (signal.statusCode !== null && signal.statusCode >= 400)
      return { kind: 'broken-destination', verified: failed, change, linked, before, signal, observed, campaigns }
    }
    case 'review':
      return { kind: 'ad-disapproval', verified: signal.status === 'disapproved', change, linked, before, signal, observed, campaigns }
  }
}
