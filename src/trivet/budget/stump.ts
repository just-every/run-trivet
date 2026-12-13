import { advance, worsens } from './allocate.ts'
import type { Balance } from './allocate.ts'
import { balance } from './balance.ts'
import type { State, Receipt } from './state.ts'
import { invalid } from './validate.ts'

export function stumpBoost(state: State, account: string, promotion: string) {
  const a = state.accounts.find(a => a.provider === 'meta' && a.id === account)
  const b = a?.boosts.find(b => b.id === promotion)
  if (!a || !b || b.owner !== 'stump') invalid('Expected a Stump-managed Meta promotion')
  return { a, b }
}

type Target = ReturnType<typeof stumpBoost>

function withCommitment(state: State, { a, b }: Target, commitmentMicros: number, receipts = b.receipts): State {
  return {
    ...state,
    accounts: state.accounts.map(account => account !== a ? account : {
      ...account,
      boosts: account.boosts.map(boost => boost !== b ? boost : { ...b, commitmentMicros, receipts }),
    }),
  }
}

export function suggestBoost(state: State, before: Balance, target: Target, requestedMicros: number) {
  const { a, b } = target
  const after = balance(withCommitment(state, target, requestedMicros))
  if (requestedMicros < (b.spend?.micros ?? 0) || worsens(before, after)) {
    return { ok: false, error: 'insufficient_balance', balance: before }
  }
  return {
    ok: true, revision: state.revision, proposedBalance: after,
    handoff: {
      owner: b.owner, provider: a.provider, account: a.id, promotion: b.id, currency: a.currency,
      previousId: b.receipts.at(-1)?.id ?? null, currentCommitmentMicros: b.commitmentMicros, requestedMicros,
    },
  }
}

export function reconcileBoost(state: State, before: Balance, expected: number, target: Target, receipt: Receipt) {
  const { b } = target
  const existing = b.receipts.find(r => r.id === receipt.id)
  if (existing) {
    if (existing.previousId !== receipt.previousId || existing.requestedMicros !== receipt.requestedMicros ||
        existing.commitmentMicros !== receipt.commitmentMicros || existing.receivedOn !== receipt.receivedOn) {
      return { ok: false, error: 'receipt_conflict', balance: before }
    }
    return confirmed(state, before, existing, true)
  }
  if (expected !== state.revision) return { ok: false, error: 'revision_conflict', balance: before }
  const last = b.receipts.at(-1)
  if (receipt.previousId !== (last?.id ?? null) || (last && receipt.receivedOn < last.receivedOn)) {
    return {
      ok: false, error: 'receipt_conflict', balance: before,
      previousId: last?.id ?? null, currentCommitmentMicros: b.commitmentMicros,
    }
  }
  const next = advance(withCommitment(state, target, receipt.commitmentMicros, [...b.receipts, receipt]))
  return confirmed(next, balance(next), receipt, false)
}

function confirmed(state: State, current: Balance, receipt: Receipt, replayed: boolean) {
  return {
    ok: true, state, balance: current, receipt, replayed,
    matchedRequest: receipt.requestedMicros === receipt.commitmentMicros,
  }
}
