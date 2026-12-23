import type { PaidSource, PaidSpend } from './results.ts'
import type { googleMonth } from './google.ts'
import type { spendWindow } from './spend.ts'
import type { Campaign, CampaignTag } from './store.ts'
import { calendar } from '../history/rows.ts'

const next = (day: string) => new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10)

/** Managed campaigns, keyed by the utm tags Trivet puts on every destination. Several campaigns can share one tag. */
export function managedSpend(report: Awaited<ReturnType<typeof spendWindow>>, requested: Campaign[], tags: CampaignTag[], from: string, to: string): PaidSpend {
  const key = ({source, campaign}: {source: string; campaign: string}) => JSON.stringify([source, campaign])
  const counted = new Set(report.rows.flatMap(row => row.campaigns)), asked = new Set(requested.map(row => row.id))
  // Bought before the window closed, but outside this answer: another page, another id, or a purchase the network has not confirmed.
  const unread = tags.filter(item => item.created < to && !counted.has(item.id)), short = new Set(unread.map(key))
  const sources = new Map<string, PaidSource>()
  const at = (item: {source: string; campaign: string}, coverage: PaidSource['coverage']) => {
    const id = key(item)
    if (!sources.has(id)) sources.set(id, {source: item.source, campaign: item.campaign, coverage, currencies: [], days: []})
    return sources.get(id)!
  }
  for (const row of report.rows) at(row, row.spendMicros === null ? 'none' : short.has(key(row)) ? 'part' : 'whole').currencies.push(row.currency)
  for (const row of report.daily) at(row, 'whole').days.push({day: row.day, currency: row.currency, micros: BigInt(row.spendMicros)})
  for (const item of unread) if (asked.has(item.id)) at(item, 'none')
  return {from, to, sources: [...sources.values()], missingDays: [], untiedDays: [], tied: true,
    notReported: 'coverage' in report && report.coverage && 'not_reported' in report.coverage ? report.coverage.not_reported.length > 0 : false,
    countedTo: report.as_of && next(report.as_of.slice(0, 10)),
    finalThrough: 'coverage' in report && report.coverage && 'final_through' in report.coverage ? report.coverage.final_through : from}
}

/** Google Ads campaigns, keyed by numeric campaign ID in the account's own calendar. Null when the report has no usable days. */
export function googleSpend(report: Awaited<ReturnType<typeof googleMonth>>): PaidSpend | null {
  if (!('currency' in report)) return null
  const from = report.month + '-01'
  const micros = (day: string, value: string) => ({day, currency: report.currency, micros: BigInt(value)})
  const untied = (days: {day: string; varianceMicros: string | null}[]) => days.filter(entry => entry.varianceMicros !== '0').map(entry => entry.day)
  // Google can still revise a finished day, so none of these days is final.
  const shared = {from, finalThrough: from}
  if ('coverage' in report) return {...shared, to: report.extracted, countedTo: report.through && report.extracted,
    missingDays: report.coverage.missingDays, untiedDays: untied(report.days), tied: true,
    sources: report.campaigns.map(item => ({source: 'google', campaign: item.id, name: item.name, coverage: 'whole', currencies: [report.currency],
      days: item.days.map(entry => micros(entry.day, entry.costMicros))}))}
  if (!('daily' in report) || !report.daily) return null
  const {rows, missingDays, days, checks} = report.daily, to = next(calendar(report.month!).at(-1)!)
  return {...shared, to, countedTo: to, missingDays, untiedDays: untied(days),
    tied: report.varianceMicros === '0' && report.daily.varianceMicros === '0',
    // A campaign can be in the month and not the days, or the other way round. Only an explicit zero month needs no days.
    sources: checks.map(check => ({source: 'google', campaign: check.id, currencies: [report.currency],
      name: (report.campaigns.find(item => item.id === check.id) ?? rows.find(row => row.id === check.id))?.name,
      coverage: check.varianceMicros === '0' || check.controlMicros === '0' && check.spendMicros === null ? 'whole' : 'part',
      days: rows.filter(row => row.id === check.id).map(row => micros(row.day, row.costMicros))}))}
}
