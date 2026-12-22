import { runChange } from './change.ts'
import { runBudget } from './budget.ts'
import { runCreative } from './creative.ts'
import { runRecovery } from './recovery.ts'
import { runSignal } from './signal.ts'
import { runTransfer } from './transfer.ts'
import { PlainError } from './source-error.ts'

const jobs = {
  budget: runBudget,
  change: runChange,
  creative: runCreative,
  recovery: runRecovery,
  signal: runSignal,
  transfer: (input: unknown) => {
    const op = (input as {op?: unknown})?.op
    if (typeof op !== 'string' || !['inventory','inspect','export','request','resume'].includes(op)) {
      throw new PlainError('The transfer job takes op inventory, inspect, export, request or resume. Send import and restore to trivet.transfer.ingest.')
    }
    return runTransfer(input)
  },
}
export const jobNames = Object.keys(jobs)

// A JSON syntax error quotes the text around it, which can be private.
function read(input: string): unknown {
  try { return JSON.parse(input) } catch { throw new PlainError('input is not valid JSON.') }
}

export async function plan(job: string, input: string) {
  if (!Object.hasOwn(jobs, job)) throw Error('Unknown job')
  const output = await jobs[job as keyof typeof jobs](read(input))
  return {job, output, providerWrites: 0}
}

export async function ingest(input: string) {
  const document = read(input) as {op?: unknown} | null
  if (document?.op !== 'import' && document?.op !== 'restore') throw new PlainError('This tool takes op import or restore. Send the other transfer operations to trivet.operations.plan.')
  return {job:'transfer', output:await runTransfer(document), providerWrites:0}
}
