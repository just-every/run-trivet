import { balance } from './balance.ts'
import { spendingRules } from './rules.ts'
import type { Account, State } from './state.ts'
import { invalid, scale, sum } from './validate.ts'

const dayMilliseconds = 86_400_000
const daysBetween = (first: string, last: string) => (Date.parse(last) - Date.parse(first)) / dayMilliseconds

type Spend = Account['campaigns'][number]['spend']

export function plan(state: State, asOf: string, staleAfterDays: number) {
  const start = state.month + '-01'
  const end = new Date(start)
  end.setUTCMonth(end.getUTCMonth() + 1)
  const days = (end.getTime() - Date.parse(start)) / dayMilliseconds
  const elapsed = Math.max(0, Math.min(days, daysBetween(start, asOf) + 1))
  const current = balance(state)

  function source(refreshedOn: string) {
    const ageDays = daysBetween(refreshedOn, asOf)
    if (ageDays < 0) invalid('Source refresh follows plan asOf')
    return { refreshedOn, ageDays, stale: ageDays > staleAfterDays }
  }

  function pace(spend: Spend, plannedMicros: number, commitmentMicros: number | null) {
    const covered = spend ? daysBetween(start, spend.through) + 1 : 0
    const lagDays = elapsed - covered
    const reported = spend ? source(spend.refreshedOn) : null
    const runRateMicros = spend ? scale(spend.micros, days, covered) : null
    const projectedMicros = runRateMicros === null || covered === days
      ? runRateMicros : Math.max(commitmentMicros ?? 0, runRateMicros)
    return {
      plannedMicros, plannedToDateMicros: scale(plannedMicros, elapsed, days),
      spendToDateMicros: spend?.micros ?? null,
      projectedMicros, knownProjectedMicros: projectedMicros ?? commitmentMicros,
      measuredThrough: spend?.through ?? null, lagDays,
      source: reported && { ...reported, stale: reported.stale || lagDays > staleAfterDays },
    }
  }

  const accounts = state.accounts.map((a, index) => {
    const campaigns = a.campaigns.map(c => ({
      id: c.id, type: c.type, billing: c.billing, budgetId: c.budgetId, ...pace(c.spend, c.allocationMicros, null),
    }))
    const boosts = a.boosts.map(b => {
      const lastReceipt = b.receipts.at(-1) ?? null
      if (lastReceipt && lastReceipt.receivedOn > asOf) invalid('Stump receipt follows plan asOf')
      return {
        id: b.id, campaignId: b.campaignId, owner: b.owner, commitmentMicros: b.commitmentMicros,
        lastReceipt, ...pace(b.spend, b.commitmentMicros, b.commitmentMicros),
      }
    })
    return {
      ...current.accounts[index], plannedToDateMicros: scale(a.allocationMicros, elapsed, days),
      ...projection([...campaigns, ...boosts], a.allocationMicros),
      campaigns, boosts,
      budgets: a.budgets.map(b => ({
        ...b, source: source(b.refreshedOn), ...spendingRules(a, b),
      })),
    }
  })
  const envelopes = current.envelopes.map(e => {
    const members = accounts.filter(a => a.currency === e.currency)
    const drivers = members.flatMap(a => [
      ...a.campaigns.map(c => driver(a, 'campaign', c)),
      ...a.boosts.map(b => driver(a, 'promotion', b)),
    ]).filter(d => d.abovePlanMicros > 0).sort((a, b) => b.abovePlanMicros - a.abovePlanMicros)
    return {
      ...e, plannedToDateMicros: scale(e.limitMicros, elapsed, days),
      ...projection(members, e.limitMicros), drivers,
    }
  })
  return {
    month: state.month, revision: state.revision, asOf, elapsedDays: elapsed, periodDays: days, staleAfterDays,
    assumptions: [
      'Company plans are spread evenly over calendar days.',
      'Observed average daily spend continues through month-end, including unmeasured days.',
      'Until fully measured, boosts project at least the confirmed commitment. Missing spend leaves a projection incomplete.',
      'Google billing estimates use the observed settings and assume a full month with no budget changes.',
    ],
    envelopes, accounts,
  }
}

type Projection = { spendToDateMicros: number | null; projectedMicros: number | null; knownProjectedMicros: number | null }

function projection(items: Projection[], limitMicros: number) {
  function observed(field: keyof Projection) {
    const values = items.map(item => item[field]).filter(value => value !== null)
    return values.length ? sum(values) : null
  }
  const spendToDateMicros = observed('spendToDateMicros')
  const knownProjectedMicros = observed('knownProjectedMicros')
  const projectedMicros = items.every(item => item.projectedMicros !== null) ? knownProjectedMicros : null
  return {
    spendToDateMicros, knownProjectedMicros, projectedMicros,
    projectedOverrunMicros: knownProjectedMicros !== null && (knownProjectedMicros > limitMicros || projectedMicros !== null)
      ? Math.max(0, knownProjectedMicros - limitMicros) : null,
  }
}

function driver(
  account: Pick<Account, 'provider' | 'id'>,
  kind: 'campaign' | 'promotion',
  item: Projection & { id: string; plannedMicros: number },
) {
  return {
    provider: account.provider, account: account.id, kind, id: item.id,
    plannedMicros: item.plannedMicros, projectedMicros: item.projectedMicros,
    abovePlanMicros: item.knownProjectedMicros === null ? 0 : item.knownProjectedMicros - item.plannedMicros,
  }
}
