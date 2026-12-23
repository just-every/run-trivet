import { calendar, costNumber, headings, metricNames, readRows } from './rows.ts'
import { difference, grouped, newer, reconcileCosts, revisions, rollup, sum, totals } from './rollup.ts'
import { idText, type History, type Spend, type Submission } from '../model.ts'
import type { Metrics, SourceRow } from './rows.ts'
import { mostStored, tooLarge } from '../source-error.ts'

interface Overlap {
  campaign: string
  month: string
  daily: Metrics
  monthly: Metrics
  monthlyLessDaily: Metrics
  dailyDates: string[]
  missingDates: string[]
  selected: Spend['grain']
}

export interface HistorySnapshot extends History {
  account: string
  month: string
  timeZone: string
  currency: string
  extracted: string
  controlMicros: number
  headers: string[]
  sourceRows: SourceRow[]
  activeRows: number[]
  overlaps: Overlap[]
}

export function reconcileHistory(input: Submission, table: string[][]): HistorySnapshot {
  if (!Number.isSafeInteger(input.controlMicros)) {
    throw new RangeError('History control must be a safe integer in micros.')
  }
  const dates = calendar(input.month)
  if (!dates.length) throw new RangeError('History month must be YYYY-MM.')
  const findings: string[] = []
  let unreadRows = false
  const gap = (finding: string) => { findings.push(finding); unreadRows = true }
  const headers = table[headings(table, 'campaign id')] ?? []
  const sourceRows = readRows(input, table, findings, gap)
  const active = revisions(sourceRows, headers, findings, gap)
  const campaigns: Spend[] = []
  const overlaps: Overlap[] = []
  const dailyCosts = new Map<string, (number | null)[]>()
  let incompleteSelectedCost = false, missing = 0
  for (const [campaign, rows] of grouped(active.filter(row => !row.total), row => row.campaign)) {
    const byDate = grouped(rows, row => row.day ?? '')
    const dailyDates = dates.filter(day => byDate.has(day))
    const missingDates = dates.filter(day => !byDate.has(day))
    // The comparison names each missing date twice, at 13 bytes. Stop here when these alone are more than can be stored.
    missing += missingDates.length
    if (missing*26 > mostStored) throw tooLarge()
    const days = dailyDates.map(day => {
      const metrics = rollup(byDate.get(day)!, `Campaign ${idText(campaign)} on ${day}`, findings, gap)
      const costs = dailyCosts.get(day) ?? []
      costs.push(metrics.costIncomplete ? null : metrics.cost)
      dailyCosts.set(day, costs)
      return {day, ...metrics}
    })
    const daily = totals(days)
    const monthlyRows = byDate.get('')
    const monthly = monthlyRows && rollup(monthlyRows, `Campaign ${idText(campaign)} in ${input.month}`, findings, gap)
    const dominated = monthly && metricNames.every(field => {
      const d = daily[field]
      const m = monthly[field]
      return d === null || m === null || difference(d, m, field) <= 0
    })
    const monthSelected = monthly && (!dailyDates.length ||
      missingDates.length > 0 && dominated && (monthly.cost !== null || daily.cost === null)) ? monthly : null
    const grain = monthSelected ? 'monthly' : 'daily'
    if (monthly && dailyDates.length) {
      const delta = (field: typeof metricNames[number]) => {
        const m = monthly[field]
        const d = daily[field]
        return m === null || d === null ? null : difference(m, d, field)
      }
      const monthlyLessDaily = {
        cost: delta('cost'), clicks: delta('clicks'),
        impressions: delta('impressions'), conversions: delta('conversions'),
      }
      overlaps.push({
        campaign, month: input.month, daily, monthly, monthlyLessDaily,
        dailyDates, missingDates, selected: grain,
      })
      const deltas = metricNames.map(field =>
        `${field === 'cost' ? 'cost micros' : field} ${monthlyLessDaily[field] ?? 'unavailable'}`)
      findings.push(`Campaign ${idText(campaign)} uses ${grain} figures. Monthly less daily is ${deltas.join(', ')}. Daily dates are ${dailyDates.join(', ')}. Missing daily dates are ${missingDates.join(', ') || 'none'}.`)
    } else if (missingDates.length) {
      findings.push(`Campaign ${idText(campaign)} has no daily figures for ${missingDates.join(', ')}.`)
    }
    const selected = monthSelected ?? daily
    if (monthSelected ? monthSelected.costIncomplete : days.some(day => day.costIncomplete)) incompleteSelectedCost = true
    const latest = [...rows].sort(newer).reverse().find(row => row.name)
    campaigns.push({
      campaign, name: latest?.name ?? '', grain, missingDays: missingDates,
      rows: rows.filter(row => monthSelected ? row.day === null : row.day !== null).map(row => row.row).sort((a, b) => a - b),
      ...selected, ...(days.length ? {days} : {}),
    })
  }

  const incompleteSpend = incompleteSelectedCost || campaigns.some(campaign => campaign.cost === null) || unreadRows
  const close = reconcileCosts(BigInt(input.controlMicros), campaigns.map(campaign => BigInt(campaign.cost ?? 0)))
  const spend = costNumber(close.spend), variance = costNumber(close.variance)
  if (!campaigns.length) findings.push('No campaign performance rows were available.')
  if (variance) findings.push(`Account control less imported spend is ${variance} micros for ${input.month}.`)
  for (const row of active.filter(row => row.total)) {
    if (/^(total:\s*account|account total)$/i.test(row.total) &&
        !row.groupKey && !row.action && !row.actionId && row.cost !== null) {
      if (!row.day) {
        findings.push(`Row ${row.row} supplies a CSV account control of ${row.cost} micros for ${row.month}. CSV control less imported spend is ${difference(row.cost, spend, 'cost')} micros. CSV control less submission control is ${difference(row.cost, input.controlMicros, 'cost')} micros.`)
        continue
      }
      const costs = dailyCosts.get(row.day)
      if (costs?.length && costs.every(cost => cost !== null)) {
        const dailySpend = sum(costs, 'cost')
        findings.push(`Row ${row.row} supplies a CSV daily account control. Control less imported daily spend is ${difference(row.cost, dailySpend, 'cost')} micros on ${row.day}.`)
        continue
      }
    }
    findings.push(`Row ${row.row} supplies ${idText(row.total)} without a comparable imported control for ${row.day ?? row.month}.`)
  }
  // Only sum selected daily observations. A mixed-grain source cannot give an account breakdown.
  const days = campaigns.length && campaigns.every(c => c.grain === 'daily')
    ? dates.filter(day => dailyCosts.has(day)).map(day => {
        const costs = dailyCosts.get(day)!
        return {day, cost: costs.every(c => c !== null) ? sum(costs,'cost') : null}
      }) : undefined
  return {
    ...(days ? {days} : {}),
    account: input.account, month: input.month, currency: input.currency, timeZone: input.timeZone,
    extracted: input.extracted, controlMicros: input.controlMicros,
    headers, sourceRows, activeRows: active.map(row => row.row), overlaps,
    campaigns, spend, variance, incompleteSpend, findings,
  }
}
