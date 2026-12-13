import { runChange } from './change.ts'
import { runBudget } from './budget.ts'
import { runCreative } from './creative.ts'
import { runRecovery } from './recovery.ts'
import { runSignal } from './signal.ts'
import { runTransfer } from './transfer.ts'

const jobs = {
  budget: runBudget,
  change: runChange,
  creative: runCreative,
  recovery: runRecovery,
  signal: runSignal,
  transfer: (input: unknown) => {
    const op = (input as {op?: unknown})?.op
    if (typeof op !== 'string' || !['inventory','inspect','export','request','resume'].includes(op)) {
      throw Error('Unknown planning operation')
    }
    return runTransfer(input)
  },
}
export const jobNames = Object.keys(jobs)

export async function plan(job: string, input: string) {
  if (!Object.hasOwn(jobs, job)) throw Error('Unknown job')
  const output = await jobs[job as keyof typeof jobs](JSON.parse(input))
  return {job, output, providerWrites: 0}
}

export async function ingest(input: string) {
  const document = JSON.parse(input)
  if (document?.op !== 'import' && document?.op !== 'restore') throw Error('Unknown transfer operation')
  return {job:'transfer', output:await runTransfer(document), providerWrites:0}
}
