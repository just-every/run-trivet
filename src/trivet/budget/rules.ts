import type { Account } from './state.ts'
import { scale } from './validate.ts'

const standardTypes = ['search', 'shopping', 'display', 'video', 'performance_max']

function campaignRule(campaign: Account['campaigns'][number]) {
  if (campaign.billing === 'pay_for_conversions') return 'pay_for_conversions'
  if (campaign.type === 'performance_max' && campaign.billing === 'pay_per_lead') return 'pay_per_lead'
  if (campaign.billing === 'standard' && standardTypes.includes(campaign.type)) return 'standard'
  return 'unverified'
}

export function spendingRules(account: Account, budget: Account['budgets'][number]) {
  const members = account.campaigns.filter(c => c.budgetId === budget.id)
  const campaigns = members.map(c => ({
    id: c.id, type: c.type, billing: c.billing,
    rule: account.provider === 'google' && budget.mode === 'average_daily' ? campaignRule(c) : budget.mode,
  }))
  const standard = campaigns.length > 0 && campaigns.every(c => c.rule === 'standard')
  const noDaily = campaigns.length > 0 &&
    campaigns.every(c => c.rule === 'pay_for_conversions' || c.rule === 'pay_per_lead')
  const known = campaigns.length > 0 &&
    campaigns.every(c => c.rule === 'standard' || c.rule === 'pay_for_conversions' || c.rule === 'pay_per_lead')

  return {
    campaigns, shared: members.length > 1,
    dailyRule: standard ? 'google_2x' : noDaily ? 'google_no_daily_limit' : 'unverified',
    indicativeDailyBillingLimitMicros: standard ? scale(budget.settingMicros, 2, 1) : null,
    indicativeMonthlyBillingLimitMicros: known ? scale(budget.settingMicros, 304, 10) : null,
  }
}
