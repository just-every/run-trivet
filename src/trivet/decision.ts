import type { Comparison, Decision, Evidence, History, Period, Report, Submission } from './model.ts'
import { cohortDates, decisionReasons } from './decision/reasons.ts'
import { coverage } from './decision/coverage.ts'
import { comparisonCsv } from './decision/export.ts'
import { named } from './decision/review.ts'
import { measured, readSnapshot } from './evidence/source.ts'
import { recoverReceipts } from './evidence/reconcile.ts'

const pendingAdvice = 'Add no spend. Check the missing receipt dates and amounts before comparing returns.'

/** Correct earlier cash comparisons without changing credits, recorded choices,
 * revision links or stored files. */
export function readSaved(snapshot: string, input: () => Submission): Report {
  const report = readSnapshot(snapshot, input)
  if (!recoverReceipts(report, input)) return report

  const { period, history, evidence, campaigns } = report
  const data = coverage(period.currency, history, evidence)
  for (const row of campaigns) {
    if (row.net !== null) row.net = data.cash(row.campaign, row.net)
    if (!data.canCompareCash(row.campaign)) row.returnOnSpend = null
  }
  if (!report.review && !history.incompleteSpend && !data.refundRisk) report.recommendation = pendingAdvice
  report.reasons = decisionReasons(period, history, evidence, campaigns, data, cohortDates(period), report.unmatchedSpend)
  return report
}

export function compare(period: Period, history: History, evidence: Evidence): Report {
  const data = coverage(period.currency, history, evidence)
  const campaigns = history.campaigns.map((spend): Comparison => {
    const outcome = data.attributed.get(spend.campaign)
    const qualified = outcome?.totals.qualified ?? 0
    const native = outcome && outcome.currency === period.currency ? outcome.totals : undefined
    const net = data.cash(spend.campaign, native?.net ?? 0)

    return {
      ...spend,
      ...measured(evidence, { qualified, won: outcome?.totals.won ?? 0, booked: native?.booked ?? 0 }),
      net,
      costPerQualified: qualified > 0 && spend.cost !== null && !history.incompleteSpend && !evidence.withheldQualified?.length ? Math.round(spend.cost / qualified) : null,
      returnOnSpend: !spend.cost || history.incompleteSpend || !data.canCompareCash(spend.campaign) || data.paidOtherwise.has(spend.campaign) || !native || net === null ? null : net / spend.cost,
    }
  })
  const unmatchedSpend = data.matchedQualified === null ? null : campaigns.reduce(
    (total, campaign) => total + (campaign.qualified === 0 ? (campaign.cost ?? 0) : 0), 0,
  )
  const dates = cohortDates(period)

  const candidate = data.completeCash && campaigns.filter(c => c.qualified && c.returnOnSpend !== null && c.returnOnSpend > 1 && !data.foreignRefunds.has(null) && !data.foreignRefunds.has(c.campaign))
    .sort((a,b) => b.returnOnSpend! - a.returnOnSpend!)[0]
  const recommendation = history.incompleteSpend ? 'Add no spend. Complete the campaign cost records.'
    : data.refundRisk ? 'Add no spend. Match the open refunds before comparing returns.'
    : data.pending.size ? pendingAdvice
    : !data.completeCash && !evidence.noPayments ? 'Add no spend. Resolve the disputed receipt evidence.'
    : history.variance !== 0 ? 'Add no spend. Resolve the difference in campaign costs.'
    : dates.immature ? 'Add no spend. Let the sales window close.'
    : candidate ? 'Add no spend. Review ' + named(candidate) + ' for a future test.'
    : 'Add no spend. Check the evidence before another test.'
  const reasons = decisionReasons(period, history, evidence, campaigns, data, dates, unmatchedSpend)
  if (candidate && !dates.immature && !history.variance && !history.incompleteSpend) {
    reasons.unshift(named(candidate) + ' returned ' + candidate.returnOnSpend!.toFixed(2) +
      '× spend in matched net receipts. Check margin and unresolved sales before treating this as profitable.')
  }
  return structuredClone({
    period,
    history,
    evidence,
    campaigns,
    unmatchedSpend,
    recommendation, reasons,
    revisit: dates.revisit,
  })
}

export function exportComparison(decision: Decision): string {
  return comparisonCsv(decision)
}
