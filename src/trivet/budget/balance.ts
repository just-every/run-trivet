import type { Account, State } from './state.ts'
import { sum } from './validate.ts'

export function balance(state: State) {
  const accounts = state.accounts.map(a => ({
    provider: a.provider, id: a.id, currency: a.currency, allocatedMicros: a.allocationMicros,
    ...reservations(a),
  }))
  const envelopes = state.envelopes.map(e => {
    const members = accounts.filter(a => a.currency === e.currency)
    const allocatedMicros = sum(members.map(a => a.allocatedMicros))
    const reservedMicros = sum(members.map(a => Math.max(a.allocatedMicros, a.reservedMicros)))
    return {
      ...e, allocatedMicros, reservedMicros,
      unallocatedMicros: e.limitMicros - allocatedMicros, availableMicros: e.limitMicros - reservedMicros,
    }
  })
  return { revision: state.revision, envelopes, accounts }
}

function reservations(account: Account) {
  const committedMicros = sum(account.boosts.map(b => b.commitmentMicros))
  const plannedMicros = sum([committedMicros, ...account.campaigns.map(c => c.allocationMicros)])
  const reservedMicros = sum([
    ...account.campaigns.map(c => Math.max(c.allocationMicros, c.spend?.micros ?? 0)),
    ...account.boosts.map(b => Math.max(b.commitmentMicros, b.spend?.micros ?? 0)),
  ])
  return {
    plannedMicros, committedMicros, reservedMicros, availableMicros: account.allocationMicros - reservedMicros,
  }
}
