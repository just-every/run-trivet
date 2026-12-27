import { idText, type Comparison, type Evidence, type History, type Period } from '../model.ts'
import { noQualification } from '../evidence/source.ts'
import { share } from './coverage.ts'
import type { coverage } from './coverage.ts'

export function cohortDates(period: Period) {
  // Use UTC for calendar arithmetic on dates already expressed in the source zone.
  const end = new Date(`${period.month}-01T00:00:00Z`)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  end.setUTCDate(end.getUTCDate() + period.windowDays)
  const completeOn = end.toISOString().slice(0, 10)
  const immature = period.asOf < completeOn
  const followUp = new Date(`${period.asOf}T00:00:00Z`)
  followUp.setUTCDate(followUp.getUTCDate() + 7)
  return { completeOn, immature, revisit: immature ? completeOn : followUp.toISOString().slice(0, 10) }
}

function describeShare(matched: bigint, unresolved: bigint, complete = true) {
  const ratio = complete ? share(matched, unresolved) : null
  return `${matched} matched, ${unresolved} unresolved (${ratio === null ? 'coverage unavailable' : `${(ratio * 100).toFixed(1)}% matched`})`
}

export function decisionReasons(
  period: Period,
  history: History,
  evidence: Evidence,
  campaigns: Comparison[],
  data: ReturnType<typeof coverage>,
  dates: ReturnType<typeof cohortDates>,
  unmatchedSpend: number | null,
): string[] {
  const { matchedQualified, unresolvedQualified } = data
  const reasons = [
    ...matchedQualified === null || unresolvedQualified === null ? [noQualification] : [
      `Qualified-lead coverage by count: ${describeShare(BigInt(matchedQualified), BigInt(unresolvedQualified), !evidence.withheldQualified?.length)}.`,
      `Spend without a matched qualified lead: ${unmatchedSpend} of ${history.spend} ${period.currency} micros imported.`,
    ],
    `Provider spend control: ${period.controlMicros} ${period.currency} micros, with a control-minus-imported variance of ${history.variance}.`,
    `Cohort basis: ${period.month} spend in ${period.timeZone}, a ${period.windowDays}-day window, and evidence as of ${period.asOf}.`,
    'Matched receipts show observed outcomes. Incremental return remains uncertain, so review the evidence and company policy before adding spend.',
  ]
  for (const [currency, { matched, unresolved }] of data.values) {
    if (data.hasBooked) reasons.push(`Booked value coverage in ${currency} micros: ${describeShare(matched.booked, unresolved.booked, data.completeBooked)}.`)
    const counted = data.received(currency)
    const net = data.pending.size ? `${counted.matched ?? '—'} matched, ${counted.unresolved ?? '—'} unresolved so far (coverage unavailable)`
      : describeShare(matched.net, unresolved.net, data.completeCash)
    reasons.push(`Net receipt coverage in ${currency} micros: ${net}.`)
  }

  if (data.refundRisk) reasons.unshift('A refund has no confirmed campaign. Find its order before relying on return or net coverage.')
  for (const id of data.foreignRefunds) reasons.push(id
    ? `Campaign ${idText(id)} has a net refund in another currency. Check the exchange rate before comparing returns.`
    : 'A refund in another currency has no confirmed ad. Check the order and exchange rate before comparing returns.')
  if (evidence.withheldQualified?.length)
    reasons.push(`${evidence.withheldQualified.length} qualified contacts have competing attribution. Cost per qualified lead is unavailable until resolved.`)
  if (history.incompleteSpend) reasons.push('Some campaign costs are unavailable. Spend totals include the amounts that could be read.')
  if (data.pending.size) reasons.unshift('A receipt ID has neither a payment date nor an amount. The missing figure could be a payment or a refund.')
  if (evidence.exceptions?.length) reasons.push('Resolve withheld amounts before relying on coverage or return.')
  reasons.push(dates.immature
    ? `Immature cohort until ${dates.completeOn}. Later qualifications, receipts or refunds may change the comparison.`
    : `The cohort reached the end of its window on ${dates.completeOn}. Late receipts and refunds may still change the observed return.`)
  if (history.variance !== 0) reasons.push('Reconcile the provider spend variance before relying on campaign cost or return.')
  if (unresolvedQualified || data.unresolved.length > 0) {
    reasons.push('Resolving campaign links for known leads and amounts may change campaign costs per lead and matched returns.')
  }
  for (const campaign of data.withoutSpend) reasons.push(`Campaign ${idText(campaign)} has outcomes but no comparable spend row.`)
  for (const [campaign, outcome] of data.attributed) {
    if (outcome.currency === null) reasons.push(`Campaign ${idText(campaign)} has mixed-currency monetary evidence. Its combined value is excluded from coverage and return.`)
    else if (outcome.currency !== period.currency) reasons.push(`Campaign ${idText(campaign)} has outcomes in ${outcome.currency} and spend in ${period.currency}. A return needs a documented exchange rate.`)
  }
  for (const campaign of campaigns) {
    if (campaign.grain === 'daily' && campaign.missingDays.length) {
      reasons.push(`Campaign ${idText(campaign.campaign)} has ${campaign.missingDays.length} missing spend dates. Recovering them may change its cost and return.`)
    }
    if ((campaign.conversions ?? 0) > 0 && campaign.qualified === 0) {
      reasons.push(`Campaign ${idText(campaign.campaign)} reports conversions at the ad network and has no matched qualified leads. The network credits those conversions to its ads, which does not show that the ads caused them. Verify downstream outcomes before another test.`)
    }
  }
  return reasons
}
