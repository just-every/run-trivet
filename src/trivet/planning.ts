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
  transfer: runTransfer,
}
export const jobNames = Object.keys(jobs)

export async function plan(job: string, input: string) {
  if (!Object.hasOwn(jobs, job)) throw Error('Unknown job')
  const output = await jobs[job as keyof typeof jobs](JSON.parse(input))
  return {job, output, providerWrites: 0}
}
