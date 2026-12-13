import type { Period } from '../model.ts'
import { array, date, integer, invalid, object, oneOf, text, unique } from './validate.ts'

const providers = ['google', 'microsoft', 'meta'] as const
const modes = ['average_daily', 'lifetime'] as const
const billingModes = ['standard', 'pay_for_conversions', 'pay_per_lead', 'other'] as const
const owners = ['stump', 'external'] as const

type Spend = { through: string; refreshedOn: string; micros: number }
type Campaign = {
  id: string
  type: string
  billing: typeof billingModes[number]
  budgetId: string | null
  allocationMicros: number
  spend: Spend | null
}
type ProviderBudget = {
  id: string
  mode: typeof modes[number]
  settingMicros: number
  refreshedOn: string
}
export type Receipt = {
  id: string
  previousId: string | null
  requestedMicros: number
  commitmentMicros: number
  receivedOn: string
}
export type Provider = typeof providers[number]
export type Account = {
  provider: Provider
  id: Period['account']
  currency: Period['currency']
  allocationMicros: number
  budgets: ProviderBudget[]
  campaigns: Campaign[]
  boosts: ReturnType<typeof boost>[]
}
export type State = {
  month: Period['month']
  revision: number
  envelopes: { currency: Period['currency']; limitMicros: number }[]
  accounts: Account[]
}

export const provider = (value: unknown) => oneOf(value, providers, 'provider')
export const accountKey = (a: Pick<Account, 'provider' | 'id'>) => JSON.stringify([a.provider, a.id])

function spend(value: unknown, month: string): Spend | null {
  if (value === null) return null
  const v = object(value, ['through', 'refreshedOn', 'micros'])
  const through = date(v.through, 'spend.through')
  const refreshedOn = date(v.refreshedOn, 'spend.refreshedOn')
  if (through.slice(0, 7) !== month || through > refreshedOn) invalid('Invalid spend coverage dates')
  return { through, refreshedOn, micros: integer(v.micros, 'spend.micros') }
}

function campaign(value: unknown, month: string): Campaign {
  const v = object(value, ['id', 'type', 'billing', 'budgetId', 'allocationMicros', 'spend'])
  return {
    id: text(v.id, 'campaign.id'), type: text(v.type, 'campaign.type'),
    billing: oneOf(v.billing, billingModes, 'campaign.billing'),
    budgetId: v.budgetId === null ? null : text(v.budgetId, 'campaign.budgetId'),
    allocationMicros: integer(v.allocationMicros, 'campaign.allocationMicros'), spend: spend(v.spend, month),
  }
}

function budget(value: unknown): ProviderBudget {
  const v = object(value, ['id', 'mode', 'settingMicros', 'refreshedOn'])
  return {
    id: text(v.id, 'budget.id'), mode: oneOf(v.mode, modes, 'budget.mode'),
    settingMicros: integer(v.settingMicros, 'budget.settingMicros'),
    refreshedOn: date(v.refreshedOn, 'budget.refreshedOn'),
  }
}

export function receipt(value: unknown): Receipt {
  const v = object(value, ['id', 'previousId', 'requestedMicros', 'commitmentMicros', 'receivedOn'])
  return {
    id: text(v.id, 'receipt.id'), previousId: v.previousId === null ? null : text(v.previousId, 'receipt.previousId'),
    requestedMicros: integer(v.requestedMicros, 'receipt.requestedMicros'),
    commitmentMicros: integer(v.commitmentMicros, 'receipt.commitmentMicros'),
    receivedOn: date(v.receivedOn, 'receipt.receivedOn'),
  }
}

function boost(value: unknown, month: string) {
  const v = object(value, ['id', 'campaignId', 'owner', 'commitmentMicros', 'spend', 'receipts'])
  const owner = oneOf(v.owner, owners, 'boost.owner')
  const commitmentMicros = integer(v.commitmentMicros, 'boost.commitmentMicros')
  const receipts = array(v.receipts, receipt, 'boost.receipts')
  unique(receipts, r => r.id, 'receipt')
  let previous: Receipt | null = null
  for (const next of receipts) {
    if (next.previousId !== (previous?.id ?? null) || (previous && next.receivedOn < previous.receivedOn)) {
      invalid('Invalid Stump receipt chain')
    }
    previous = next
  }
  if (previous && (owner !== 'stump' || previous.commitmentMicros !== commitmentMicros)) {
    invalid('Stump receipts must match the current boost commitment')
  }
  return {
    id: text(v.id, 'boost.id'), campaignId: v.campaignId === null ? null : text(v.campaignId, 'boost.campaignId'),
    owner, commitmentMicros, spend: spend(v.spend, month), receipts,
  }
}

export function currency(value: unknown): string {
  const code = text(value, 'currency')
  if (!/^[A-Z]{3}$/.test(code)) invalid('Currency must be a three-letter uppercase code')
  return code
}

function account(value: unknown, month: string): Account {
  const v = object(value, ['provider', 'id', 'currency', 'allocationMicros', 'budgets', 'campaigns', 'boosts'])
  const network = provider(v.provider)
  const budgets = array(v.budgets, budget, 'account.budgets')
  const campaigns = array(v.campaigns, item => campaign(item, month), 'account.campaigns')
  const boosts = array(v.boosts, item => boost(item, month), 'account.boosts')
  const budgetIds = unique(budgets, b => b.id, 'provider budget')
  if (campaigns.some(c => c.budgetId !== null && !budgetIds.has(c.budgetId))) invalid('Unknown campaign budget')
  if (network !== 'meta' && boosts.length) invalid('Boosts must belong to a Meta account')
  unique(boosts, b => b.id, 'promotion')
  const deliveryIds = campaigns.map(c => c.id)
  for (const b of boosts) if (b.campaignId !== null) deliveryIds.push(b.campaignId)
  unique(deliveryIds, id => id, 'campaign delivery')
  return {
    provider: network, id: text(v.id, 'account.id'), currency: currency(v.currency),
    allocationMicros: integer(v.allocationMicros, 'account.allocationMicros'), budgets, campaigns, boosts,
  }
}

export function readState(value: unknown): State {
  const v = object(value, ['month', 'revision', 'envelopes', 'accounts'])
  const month = text(v.month, 'month')
  date(month + '-01', 'month')
  const envelopes = array(v.envelopes, item => {
    const e = object(item, ['currency', 'limitMicros'])
    return { currency: currency(e.currency), limitMicros: integer(e.limitMicros, 'envelope.limitMicros') }
  }, 'envelopes')
  const accounts = array(v.accounts, item => account(item, month), 'accounts')
  unique(accounts, accountKey, 'provider account')
  const currencies = unique(envelopes, e => e.currency, 'currency envelope')
  if (accounts.some(a => !currencies.has(a.currency))) invalid('Account has no native currency envelope')
  return { month, revision: integer(v.revision, 'revision'), envelopes, accounts }
}
