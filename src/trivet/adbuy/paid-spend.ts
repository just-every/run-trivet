import type { PaidSpend } from './results.ts'
import type { googleMonth } from './google.ts'
import type { spendWindow } from './spend.ts'
import { calendar } from '../history/rows.ts'

const next = (day: string) => new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10)

/** Managed campaigns, keyed by the utm tags Trivet puts on every destination. */
export function managedSpend(report: Awaited<ReturnType<typeof spendWindow>>, from: string, to: string): PaidSpend {
  const sources = new Map<string, PaidSpend['sources'][number]>()
  const at = ({source, campaign}: {source: string; campaign: string}) => {
    const id = JSON.stringify([source, campaign])
    if (!sources.has(id)) sources.set(id, {source, campaign, currencies: [], days: []})
    return sources.get(id)!
  }
  for (const row of report.rows) at(row).currencies.push(row.currency)
  for (const row of report.daily) at(row).days.push({day: row.day, currency: row.currency, micros: BigInt(row.spendMicros)})
  return {from, to, sources: [...sources.values()], sparse: false, missingDays: [],
    countedTo: report.as_of && next(report.as_of.slice(0, 10)),
    finalThrough: 'coverage' in report && report.coverage && 'final_through' in report.coverage ? report.coverage.final_through : from}
}

/** Google Ads campaigns, keyed by numeric campaign ID in the account's own calendar. Null when the report has no usable days. */
export function googleSpend(report: Awaited<ReturnType<typeof googleMonth>>): PaidSpend | null {
  if (!('currency' in report)) return null
  const from = report.month + '-01', dates = calendar(report.month!)
  // Google can still revise a finished day, so none of these days is final.
  const shared = {from, finalThrough: from, sparse: true}
  const micros = (day: string, value: string) => ({day, currency: report.currency, micros: BigInt(value)})
  if ('coverage' in report) return {...shared, to: report.extracted, countedTo: report.through && report.extracted, missingDays: report.coverage.missingDays,
    sources: report.campaigns.map(item => ({source: 'google', campaign: item.id, name: item.name, currencies: [report.currency],
      days: item.days.map(entry => micros(entry.day, entry.costMicros))}))}
  if (!('daily' in report) || !report.daily) return null
  const {rows, missingDays} = report.daily, to = next(dates.at(-1)!)
  return {...shared, to, countedTo: to, missingDays, sources: report.campaigns.map(item => ({
    source: 'google', campaign: item.id, name: item.name, currencies: [report.currency],
    days: rows.filter(row => row.id === item.id).map(row => micros(row.day, row.costMicros))}))}
}
