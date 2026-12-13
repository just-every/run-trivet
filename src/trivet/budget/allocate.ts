import { balance } from './balance.ts'
import { accountKey, currency, provider } from './state.ts'
import type { Account, State } from './state.ts'
import { array, integer, invalid, object, safe, text, unique } from './validate.ts'

export type Balance = ReturnType<typeof balance>

export function allocate(state: State, before: Balance, expected: number, value: unknown, limitEdits: unknown) {
  const changes = array(value, item => {
    const v = object(item, ['provider', 'account', 'campaign', 'allocationMicros'])
    return {
      provider: provider(v.provider), id: text(v.account, 'change.account'),
      campaign: v.campaign === null ? null : text(v.campaign, 'change.campaign'),
      allocationMicros: integer(v.allocationMicros, 'change.allocationMicros'),
    }
  }, 'changes')
  const limits = limitEdits === undefined ? [] : array(limitEdits, item => {
    const v = object(item, ['currency', 'limitMicros'])
    return { currency: currency(v.currency), limitMicros: integer(v.limitMicros, 'limitMicros') }
  }, 'limits')
  unique(limits, e => e.currency, 'envelope target')
  if (!changes.length && !limits.length) invalid('Expected at least one allocation or limit change')
  if (expected !== state.revision) return { ok: false, error: 'revision_conflict', balance: before }

  const limitByCurrency = new Map(limits.map(e => [e.currency, e.limitMicros]))
  const nextEnvelopes = state.envelopes.map(e => {
    const limitMicros = limitByCurrency.get(e.currency)
    limitByCurrency.delete(e.currency)
    return limitMicros === undefined ? e : { ...e, limitMicros }
  })
  if (limitByCurrency.size) invalid('Unknown currency envelope')
  const accounts = new Map(state.accounts.map(a => [accountKey(a), a]))
  const edits = new Map<string, Map<string | null, number>>()
  for (const change of changes) {
    const key = accountKey(change)
    const account = accounts.get(key)
    if (!account || (change.campaign !== null && !account.campaigns.some(c => c.id === change.campaign))) {
      invalid('Unknown allocation target')
    }
    const targets = edits.get(key) ?? new Map<string | null, number>()
    if (targets.has(change.campaign)) invalid('Duplicate allocation target')
    targets.set(change.campaign, change.allocationMicros)
    edits.set(key, targets)
  }

  const affectedBudgets: {
    provider: Account['provider']; account: string; currency: string; id: string; campaigns: string[]; shared: boolean
  }[] = []
  let changed = nextEnvelopes.some((e, i) => e.limitMicros !== state.envelopes[i].limitMicros)
  const nextAccounts = state.accounts.map(a => {
    const targets = edits.get(accountKey(a))
    if (!targets) return a
    const allocationMicros = targets.get(null) ?? a.allocationMicros
    const accountChanged = allocationMicros !== a.allocationMicros
    const affectedIds = new Set<string>()
    const campaigns = a.campaigns.map(c => {
      const amount = targets.get(c.id)
      if (amount === undefined || amount === c.allocationMicros) return c
      changed = true
      if (c.budgetId !== null) affectedIds.add(c.budgetId)
      return { ...c, allocationMicros: amount }
    })
    if (accountChanged) changed = true
    for (const b of a.budgets) {
      const members = campaigns.filter(c => c.budgetId === b.id).map(c => c.id)
      if (affectedIds.has(b.id) || (accountChanged && members.length)) {
        affectedBudgets.push({
          provider: a.provider, account: a.id, currency: a.currency, id: b.id,
          campaigns: members, shared: members.length > 1,
        })
      }
    }
    return { ...a, allocationMicros, campaigns }
  })

  const next = changed ? advance({ ...state, accounts: nextAccounts, envelopes: nextEnvelopes }) : state
  const after = balance(next)
  if (worsens(before, after)) return { ok: false, error: 'insufficient_balance', balance: before }
  return { ok: true, state: next, balance: after, affectedBudgets }
}

export function worsens(before: Balance, after: Balance): boolean {
  return after.accounts.some((a, i) => a.availableMicros < Math.min(0, before.accounts[i].availableMicros)) ||
    after.envelopes.some((e, i) => e.availableMicros < Math.min(0, before.envelopes[i].availableMicros))
}

export function advance(state: State): State {
  return { ...state, revision: safe(BigInt(state.revision) + 1n) }
}
