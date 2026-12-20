import { difference, grouped, reconcileCosts } from '../history/rollup.ts'

export interface Campaign {
  id: string
  status: string
  costMicros: string
  name?: string
  clicks?: string
  impressions?: string
  conversions?: number
}

export type Observation = Campaign & {day:string}

// Missing observations must remain distinguishable from an explicit zero.
function tie(control: string | undefined, rows: Campaign[]) {
  const spend = rows.length ? rows.reduce((sum,row) => sum + BigInt(row.costMicros), 0n) : null
  return {
    controlMicros:control ?? null,
    spendMicros:spend?.toString() ?? null,
    varianceMicros:control !== undefined && spend !== null ? String(BigInt(control) - spend) : null,
  }
}

export function dailyBreakdown(calendar: string[], control: string, campaigns: Campaign[],
  controls: Map<string,string>, rows: Observation[]) {
  const reasons = new Set<string>()
  const byDay = grouped(rows, r => r.day)
  const byCampaign = grouped(rows, r => r.id)
  const days = calendar.filter(day => controls.has(day) || byDay.has(day)).map(day => {
    const result = tie(controls.get(day), byDay.get(day) ?? [])
    if (result.controlMicros === null) reasons.add('missing_daily_control')
    else if (result.spendMicros === null) reasons.add('missing_daily_campaigns')
    else if (result.varianceMicros !== '0') reasons.add('daily_control_difference')
    return {day,...result}
  })
  const missingDays = calendar.filter(day => !controls.has(day) && !byDay.has(day))
  const account = reconcileCosts(BigInt(control), [...controls.values()].map(v => BigInt(v)))
  if (account.variance) reasons.add('daily_month_difference')

  const monthly = new Map(campaigns.map(c => [c.id,c]))
  const checks = [...new Set([...monthly.keys(),...byCampaign.keys()])].map(id => {
    const campaign = monthly.get(id)
    const observations = byCampaign.get(id) ?? []
    const result = tie(campaign?.costMicros, observations)
    if (!campaign) reasons.add('missing_monthly_campaign')
    else if (!observations.length) reasons.add('missing_daily_campaign')
    else if (result.varianceMicros !== '0') reasons.add('campaign_difference')
    const differences: string[] = [], unavailable: string[] = []
    if (campaign && observations.length) {
      for (const field of ['clicks','impressions','conversions'] as const) {
        const incomplete = observations.some(row => row[field] === undefined)
        if (incomplete || campaign[field] === undefined) unavailable.push(field)
        if (incomplete) continue
        const total = observations.reduce((sum,row) => sum + Number(row[field]), 0)
        if (Math.abs(total) > Number.MAX_SAFE_INTEGER) reasons.add('unsafe_metric_total')
        if (campaign[field] !== undefined && difference(Number(campaign[field]),total,field))
          differences.push(field)
      }
      if (differences.length) reasons.add('campaign_metric_difference')
    }
    return {id,...result,differences,unavailable}
  })
  return {days, missingDays, checks, rows, controlMicros:String(account.spend),
    varianceMicros:String(account.variance), reasons:[...reasons]}
}
