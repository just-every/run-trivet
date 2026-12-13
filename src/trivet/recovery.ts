import { recover } from './recovery/control.ts'
import { diagnose } from './recovery/diagnosis.ts'
import { job } from './recovery/input.ts'
import { InvalidInput } from './recovery/json.ts'

export function runRecovery(input: unknown): unknown {
  try {
    const parsed = job(input)
    const diagnosis = diagnose(parsed, parsed.asOf)
    return {
      ok: true,
      account: parsed.account,
      incidentId: parsed.id,
      asOf: parsed.asOf,
      diagnosis,
      exposure: parsed.exposure.filter(row => row.at <= parsed.asOf && diagnosis.campaigns.includes(row.campaignId)),
      recovery: parsed.request ? recover(parsed, parsed.request) : null,
    }
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error
    return { ok: false, error: error.message }
  }
}
