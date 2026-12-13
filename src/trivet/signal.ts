import { correction, diagnostics } from './signal/diagnostics.ts'
import { prepare } from './signal/prepare.ts'
import { recordReceipt } from './signal/receipt.ts'
import { record } from './signal/validate.ts'

export type { SignalTransport } from './signal/transport.ts'

export function runSignal(input: unknown): unknown {
  const operation = record(input)
  switch (operation?.op) {
    case 'validate': return prepare(operation, false)
    case 'submit': return prepare(operation, true)
    case 'receipt': return recordReceipt(operation)
    case 'diagnostics': return diagnostics(operation)
    case 'correction': return correction(operation)
    default: return { ok: false, code: 'invalid_operation' }
  }
}
