import { credited } from '../credited.ts'
import { NetworkFailure, tokenRefused, type AdNetwork } from './network.ts'
import { decimal, historyCost } from './spec.ts'
import type { Campaign } from './store.ts'

const definition = 'Spend, impressions, clicks and network-counted conversions the ad network reports for campaigns Trivet created, '
  + 'by UTC day in [from,to). Rows key on utm_source and utm_campaign, the tags Trivet puts on every destination, so they join '
  + 'visit and paid-join rows read by the same source and campaign. Spend in other campaigns or accounts is not counted. '
  + credited

type Metrics = { spendMicros: number; impressions: number; clicks: number; conversions: number }
const zero = (): Metrics => ({ spendMicros: 0, impressions: 0, clicks: 0, conversions: 0 })
const add = (into: Metrics, from: Metrics) => {
  into.spendMicros += from.spendMicros; into.impressions += from.impressions; into.clicks += from.clicks; into.conversions += from.conversions
}
const csvCell = (value: string) => /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value

/** Spend by source and campaign over a [from,to) UTC window, with as-of and coverage. */
export async function spendWindow(network: AdNetwork, campaigns: Campaign[], from: string, to: string, paged = false) {
  const window = { from: from + 'T00:00:00.000Z', to: to + 'T00:00:00.000Z', time_zone: 'UTC', end: 'exclusive' }
  const empty = (status: 'no_source' | 'read_failed', reasons: string[], extra: Record<string, unknown> = {}) =>
    ({ window, as_of: null, status, reasons, definition, rows: [], daily: [], totals: [], ...extra })
  if (network.missing.length) return empty('no_source', ['network_not_connected'], { needs: network.missing })
  if (!campaigns.length) return empty('no_source', ['no_campaigns'])
  const placed = campaigns.filter(c => c.networkId && c.created < window.to)
  const unconfirmed = campaigns.filter(c => !c.networkId && c.created < window.to).map(c => c.id)
  if (!placed.length && !unconfirmed.length) return empty('no_source', ['no_campaign_in_window'])
  if (placed.some(c => c.network !== network.name || c.source !== network.source)) return empty('read_failed', ['network_mismatch'])
  let report
  try { report = placed.length ? await network.spend(placed.map(c => c.networkId!), from, to) : null }
  catch (error) {
    if (error instanceof NetworkFailure) return empty('read_failed', [error.kind === 'refused' ? 'network_refused' : 'network_unavailable'],
      error.details.needs ? { detail: error.message, needs: error.details.needs, next: tokenRefused.next }
        // The broker's own sentence stays with the broker.
        : { detail: error.kind === 'refused' ? 'The broker refused the spend read.' : error.message })
    throw error
  }
  if (!report) return empty('no_source', ['campaign_unconfirmed'], { coverage: { unconfirmed } })
  const byId = new Map(placed.map(c => [c.networkId!, c]))
  const rows = new Map<string, { source: string; campaign: string; currency: string; campaigns: Set<string> } & Metrics>()
  const daily = new Map<string, { day: string; source: string; campaign: string; currency: string } & Metrics>()
  for (const c of placed) {
    const key = [c.source, c.key, c.spec.currency].join('\n')
    if (!rows.has(key)) rows.set(key, { source: c.source, campaign: c.key, currency: c.spec.currency, campaigns: new Set(), ...zero() })
    rows.get(key)!.campaigns.add(c.id)
  }
  const perCampaign = new Map<string, Metrics>()
  const observed = new Set<string>()
  for (const d of report.days) {
    const c = byId.get(d.campaign)
    const observation = d.day + '/' + d.campaign
    if (!c || d.day < from || d.day >= to || observed.has(observation))
      return empty('read_failed', ['invalid_spend_row'])
    observed.add(observation)
    const key = [c.source, c.key, c.spec.currency].join('\n')
    add(rows.get(key)!, d)
    if (!daily.has(key + '\n' + d.day)) daily.set(key + '\n' + d.day, { day: d.day, source: c.source, campaign: c.key, currency: c.spec.currency, ...zero() })
    add(daily.get(key + '\n' + d.day)!, d)
    if (!perCampaign.has(c.id)) perCampaign.set(c.id, zero())
    add(perCampaign.get(c.id)!, d)
  }
  const reasons: string[] = paged ? ['campaign_page'] : []
  if (Date.parse(window.to) > Date.parse(report.asOf)) reasons.push('window_open')
  if (to > report.finalThrough) reasons.push('provisional')
  if (unconfirmed.length) reasons.push('campaign_unconfirmed')
  const asked: string[] = []
  for (let at = Date.parse(window.from); at < Math.min(Date.parse(window.to), Date.parse(report.asOf)); at += 864e5) asked.push(new Date(at).toISOString().slice(0, 10))
  const notFinal = asked.filter(day => day >= report.finalThrough)
  // A final day without a row cost nothing. Any later finished day without one is unknown, so name it instead of leaving it out in silence.
  // A campaign that has already spent its hard cap cannot have cost more. One that the network read back on the last of these days
  // as not running and nothing spent, such as an ad still in review, has cost nothing.
  const idle = (c: Campaign) => c.observed && c.observed.status !== 'active' && c.observed.spentMicros === 0 && c.observedAt!.slice(0, 10) >= (asked.at(-1) ?? to)
  const notReported = placed.flatMap(c => {
    const { startDate, endDate, capMicros } = c.spec
    if (idle(c) || (perCampaign.get(c.id)?.spendMicros ?? 0) >= capMicros) return []
    const days = notFinal.filter(day => day < report.asOf.slice(0, 10) && day >= c.created.slice(0, 10)
      && (!startDate || day >= startDate) && (!endDate || day <= endDate) && !observed.has(day + '/' + c.networkId))
    return days.length ? [{ id: c.id, campaign: c.key, days }] : []
  })
  // With no final day and no figure at all in the window, nothing is known. That is null, never a 0.
  const known = (ids: Iterable<string>) => from < report.finalThrough || [...ids].some(id => perCampaign.has(id)) || [...ids].every(id => placed.some(c => c.id === id && idle(c)))
  const blank = { spendMicros: null, spend: null, impressions: null, clicks: null, conversions: null }
  const totals = new Map<string, number>()
  for (const r of rows.values()) if (known(r.campaigns)) totals.set(r.currency, (totals.get(r.currency) ?? 0) + r.spendMicros)
  if (![...totals.values()].every(Number.isSafeInteger)) return empty('read_failed', ['spend_out_of_range'])
  const historyCsv = ['Campaign ID,Campaign,Cost,Clicks,Impressions,Conversions', ...placed.filter(c => known([c.id])).map(c => {
    const m = perCampaign.get(c.id) ?? zero()
    return [c.networkId!, c.spec.name, historyCost(m.spendMicros, c.spec.currency), m.clicks, m.impressions, m.conversions].map(v => csvCell(String(v))).join(',')
  })].join('\n')
  return {
    window, as_of: report.asOf, status: reasons.length ? 'partial' : 'complete', reasons, definition,
    coverage: {
      counted: { from: window.from, to: new Date(Math.min(Date.parse(window.to), Date.parse(report.asOf))).toISOString() },
      final_through: report.finalThrough, not_final: notFinal, not_reported: notReported, campaigns: placed.length, unconfirmed,
    },
    rows: [...rows.values()].map(({ campaigns: ids, ...r }) => ({ ...r, spend: decimal(r.spendMicros, r.currency), ...(known(ids) ? {} : blank), campaigns: [...ids] })),
    daily: [...daily.values()].sort((a, b) => a.day.localeCompare(b.day) || a.campaign.localeCompare(b.campaign)),
    totals: [...totals].map(([currency, spendMicros]) => ({ currency, spendMicros, spend: decimal(spendMicros, currency) })),
    ...(!paged ? {historyCsv} : {}),
  }
}
