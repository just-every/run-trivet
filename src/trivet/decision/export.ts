import type { Decision } from '../model.ts'
import { credited } from '../credited.ts'
import { coverage, share } from './coverage.ts'
import { headline } from './finding.ts'
import { cohortDates, decisionReasons } from './reasons.ts'

const columns = [
  'record_type', 'field', 'value', 'campaign_id', 'campaign_name', 'currency',
  'spend_micros', 'clicks', 'impressions', 'google_conversions',
  'matched_qualified', 'unresolved_qualified', 'qualified_coverage', 'matched_won',
  'matched_booked_micros', 'unresolved_booked_micros', 'booked_coverage',
  'matched_net_micros', 'unresolved_net_micros', 'net_coverage',
  'cost_per_qualified_micros', 'matched_return_on_spend',
  'history_rows', 'evidence_rows', 'spend_grain', 'missing_spend_days', 'withheld_qualified',
] as const

type Cell = string | number | bigint | null
type CsvRow = Partial<Record<typeof columns[number], Cell>>

function cell(value: Cell | undefined): string {
  if (value == null) return ''
  if (typeof value !== 'string') return String(value)
  const formula = /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠\t\r\n]/u
  // A spreadsheet set to semicolons or tabs splits inside the quotation marks, so a formula can begin there as well.
  const inside = /([;\t\r\n][\s"\p{Cc}\p{Cf}]*)([=+\-@＝＋－＠]?)/gu
  const text = (formula.test(value) ? "'" + value : value).replace(inside, (_, start, sign) => sign ? start + "'" + sign : start)
  return '"' + text.replace(/"/g, '""') + '"'
}

export function comparisonCsv({ id, actor, recorded, report }: Decision): string {
  const { period, history, evidence } = report
  const data = coverage(period.currency, history, evidence)
  const dates = cohortDates(period)
  const received = (net: number | bigint | null) => evidence.noPayments ? null : net
  const metadata = {
    decision_id: id, actor, recorded, account: period.account, month: period.month,
    currency: period.currency, time_zone: period.timeZone, extracted: period.extracted,
    as_of: period.asOf, window_days: period.windowDays, qualification: period.qualification,
    cohort_complete_on: dates.completeOn, cohort_status: dates.immature ? 'immature' : 'mature',
    provider_control_micros: period.controlMicros, imported_spend_micros: history.spend,
    control_less_imported_micros: history.variance, unmatched_spend_micros: report.unmatchedSpend,
    spend_complete: history.incompleteSpend ? 0 : 1,
    ...(report.imported ? { imported_from: report.imported.source, imported_notes: report.imported.notes ?? '',
      imported_rows_without_date: report.imported.undated.rows, reviewed: report.review ? 1 : 0 } : {}),
    recommendation: headline(report), revisit: report.revisit,
    ...(report.campaigns.some(c => c.conversions) ? { google_conversions_note: credited } : {}),
  }
  const rows: CsvRow[] = Object.entries(metadata).map(([field, value]) => ({
    record_type: 'decision', field, value,
  }))
  rows.push({
    record_type: 'qualified_coverage', matched_qualified: data.matchedQualified,
    unresolved_qualified: data.unresolvedQualified,
    withheld_qualified: data.matchedQualified === null ? null : evidence.withheldQualified?.length ?? 0,
    qualified_coverage: data.matchedQualified === null || data.unresolvedQualified === null || evidence.withheldQualified?.length
      ? null : share(BigInt(data.matchedQualified), BigInt(data.unresolvedQualified)),
  })
  for (const [currency, value] of data.values) {
    const { matched, unresolved } = value, counted = data.received(currency)
    rows.push({
      record_type: 'value_coverage', currency,
      matched_booked_micros: data.hasBooked ? matched.booked : null, unresolved_booked_micros: data.hasBooked ? unresolved.booked : null,
      booked_coverage: data.completeBooked ? share(matched.booked, unresolved.booked) : null,
      matched_net_micros: received(counted.matched), unresolved_net_micros: received(counted.unresolved),
      net_coverage: data.completeCash ? share(matched.net, unresolved.net) : null,
    })
  }
  // Customers known to have come without an ad. They belong to no campaign, and nothing about them is unresolved.
  for (const { currency, totals } of data.noAd) rows.push({
    record_type: 'no_ad_outcomes', currency, matched_qualified: totals.qualified, matched_won: totals.won,
    matched_booked_micros: totals.booked, matched_net_micros: received(totals.net),
  })

  if (report.review) {
    for (const call of report.review.calls) {
      rows.push({ record_type:'campaign_decision', campaign_id:call.campaign, value:call.choice })
    }
    rows.push({ record_type:'decision', field:'review_reasons', value:report.review.reasons })
  }
  const evidenceRows = new Map<string, number[]>()
  for (const { campaign, row } of evidence.matches) {
    if (campaign === null) continue
    const source = evidenceRows.get(campaign) ?? []
    source.push(row)
    evidenceRows.set(campaign, source)
  }
  for (const campaign of report.campaigns) {
    const outcome = data.attributed.get(campaign.campaign)
    const native = outcome?.currency === period.currency
    const sourceRows = evidenceRows.get(campaign.campaign)?.join(' ')
    rows.push({
      record_type: 'campaign', campaign_id: campaign.campaign, campaign_name: campaign.name,
      currency: period.currency, spend_micros: campaign.cost, clicks: campaign.clicks,
      impressions: campaign.impressions, google_conversions: campaign.conversions,
      // Blank when no sales record names the campaign. That is not a count of zero.
      matched_qualified: outcome ? campaign.qualified : null, matched_won: outcome ? campaign.won : null,
      matched_booked_micros: native ? campaign.booked : null,
      matched_net_micros: native && !evidence.noPayments && (!data.paidOtherwise.has(campaign.campaign) || data.hasCash(campaign.campaign)) ? campaign.net : null,
      cost_per_qualified_micros: campaign.costPerQualified,
      matched_return_on_spend: outcome ? campaign.returnOnSpend : null,
      history_rows: campaign.rows.join(' '), evidence_rows: sourceRows,
      spend_grain: campaign.grain, missing_spend_days: campaign.missingDays.join(' '),
    })
    if (outcome?.currency && !native) {
      rows.push({
        record_type: 'foreign_outcomes', campaign_id: campaign.campaign, currency: outcome.currency,
        matched_booked_micros: data.hasBooked ? outcome.totals.booked : null, matched_net_micros: received(outcome.totals.net),
        evidence_rows: sourceRows,
      })
    }
  }
  for (const item of evidence.withheldQualified ?? []) rows.push({
    record_type: 'withheld_qualification', value: item.reason, evidence_rows: item.rows.join(' '), withheld_qualified: 1,
  })
  for (const item of evidence.exceptions ?? []) {
    const choices = item.amounts.length ? item.amounts : [{currency:null,micros:null}]
    for (const {currency,micros} of choices) rows.push({
      record_type: 'withheld_value', field: item.kind, value: item.reason, currency, campaign_id: item.pendingCampaign,
      evidence_rows: item.rows.join(' '),
      unresolved_booked_micros: item.kind === 'booked' ? micros : null,
      unresolved_net_micros: item.kind === 'net' ? micros : null,
    })
  }
  // Legacy saved reasons may include unstructured diagnostics from private columns.
  // Recreate shareable rationale from saved structured data only.
  for (const value of decisionReasons(period,history,evidence,report.campaigns,data,dates,report.unmatchedSpend))
    rows.push({ record_type: 'reason', value })
  rows.push({record_type:'source_findings',field:'history',value:history.findings.length},
    {record_type:'source_findings',field:'evidence',value:evidence.findings.length})
  const records = rows.map(row => columns.map(column => cell(row[column])).join(','))
  return [columns.join(','), ...records, ''].join('\r\n')
}
