import { assess, checkDestinations } from './creative/check.ts'
import { assetKey, readBinding, readCheckpoint } from './creative/evidence.ts'
import { handoff } from './creative/handoff.ts'
import { Invalid, choice, list, record, through } from './creative/read.ts'

export function runCreative(input: unknown): unknown {
  try {
    const job = record(input, 'input')
    const operation = choice(job.operation, 'operation', ['creative.bind', 'destination.check', 'creative.handoff'])
    if (operation === 'creative.bind') {
      const binding = readBinding(job.binding, 'binding')
      const rights = new Map(binding.rights.map(right => [assetKey(right), right]))
      const assessment = assess(binding, null, binding.destination, rights)
      return { ok: true, operation, binding, assessment }
    }

    const checkpoint = readCheckpoint(job.checkpoint, 'checkpoint')
    if (operation === 'creative.handoff') return { ok: true, operation, ...handoff(job, checkpoint) }
    const bindings = list(job.bindings, 'bindings', readBinding)
    for (const binding of bindings) through(binding.at, checkpoint.asOf, 'bindings.at')
    return { ok: true, operation, ...checkDestinations(job, checkpoint, bindings) }
  } catch (error) {
    if (error instanceof Invalid) return { ok: false, error: error.message }
    throw error
  }
}
