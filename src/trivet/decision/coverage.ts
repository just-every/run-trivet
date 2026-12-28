import { withoutAd } from '../evidence/reconcile.ts'
import { orderKey } from '../evidence/owed.ts'
import { canCountBooked, measured } from '../evidence/source.ts'
import type { Evidence, History, Outcomes, Report, Spend } from '../model.ts'

type Money = Pick<Outcomes, 'booked' | 'net'>
type Bucket = 'matched' | 'unresolved' | 'noAd'
const emptyValue = (): Record<Bucket, { booked: bigint; net: bigint }> =>
  ({ matched: { booked: 0n, net: 0n }, unresolved: { booked: 0n, net: 0n }, noAd: { booked: 0n, net: 0n } })

/** What the customers brought who are known to have come without an ad, by currency. */
function broughtByNoAd({ matches }: Evidence) {
  const found = new Map<string, Outcomes>()
  for (const match of matches) if (withoutAd(match) && (match.qualified || match.won || match.booked || match.net || match.measuredZero)) {
    const { qualified, won, booked, net } = found.get(match.currency) ?? { qualified: 0, won: 0, booked: 0, net: 0 }
    found.set(match.currency, { qualified: qualified + Number(match.qualified), won: won + Number(match.won), booked: booked + match.booked, net: net + match.net })
  }
  return found
}

function refunds(evidence: Evidence, currency: string, campaignIds: ReadonlySet<string>) {
  // A known refund with an unknown ad can lower the matched return even if an
  // unrelated unassigned payment makes total unresolved cash positive.
  const unassigned = new Map<string, bigint>(), other = new Map<string | null, Map<string, bigint>>()
  for (const match of evidence.matches) {
    if (!match.net || match.campaign || withoutAd(match)) continue
    if (match.currency === currency) {
      const key = orderKey(match)
      unassigned.set(key, (unassigned.get(key) ?? 0n) + BigInt(match.net))
    } else {
      // Keep the matched native ratio, but never promote an ad on the strength
      // of it when a refund in another currency could change the decision.
      const campaign = match.names && campaignIds.has(match.names) ? match.names : null
      const totals = other.get(campaign) ?? new Map<string, bigint>()
      const key = JSON.stringify([match.currency, campaign ? '' : orderKey(match)])
      totals.set(key, (totals.get(key) ?? 0n) + BigInt(match.net))
      other.set(campaign, totals)
    }
  }
  const negative = (amounts: Map<string, bigint>) => [...amounts.values()].some(amount => amount < 0n)
  const foreignRefunds = new Set([...other].flatMap(([campaign, totals]) => negative(totals) ? [campaign] : []))
  const refundRisk = negative(unassigned)
  return { refundRisk, foreignRefunds }
}

export function coverage(currency: string, history: History, evidence: Evidence) {
  const campaignIds = new Set(history.campaigns.map(({ campaign }) => campaign))
  const sourceCurrencies = new Map<string, Set<string>>()
  // Keep dated zeros and payments that cancel separate from empty subtotals.
  const counted = new Map<string, Set<string | null>>()
  for (const match of evidence.matches) {
    if (match.net || match.measuredZero) {
      const seen = counted.get(match.currency) ?? new Set<string | null>()
      seen.add(withoutAd(match) ? 'none' : match.campaign)
      counted.set(match.currency, seen)
    }
    if (match.campaign === null || (match.booked === 0 && match.net === 0)) continue
    const currencies = sourceCurrencies.get(match.campaign) ?? new Set<string>()
    currencies.add(match.currency)
    sourceCurrencies.set(match.campaign, currencies)
  }

  const attributed = new Map<string, { totals: Outcomes; currency: string | null }>()
  const values = new Map([[currency, emptyValue()]])
  const withoutSpend: string[] = []
  let completeValueCoverage = true
  let matchedQualified = 0
  let unresolvedQualified = 0
  let noAdQualified = 0
  let matchedWon = 0, unresolvedWon = 0, noAdWon = 0

  function addValue(code: string, totals: Money, bucket: Bucket) {
    const value = values.get(code) ?? emptyValue()
    value[bucket].booked += BigInt(totals.booked)
    value[bucket].net += BigInt(totals.net)
    values.set(code, value)
  }

  for (const summary of evidence.attributed) {
    const { campaign, totals } = summary
    const sources = sourceCurrencies.get(campaign)
    // A campaign summary has no currency field. Its monetary rows can identify
    // a single denomination, but they cannot split a deduplicated mixed total.
    const code = sources && sources.size > 1 ? null : (sources?.values().next().value ?? currency)
    attributed.set(campaign, { totals, currency: code })
    if (code === null) completeValueCoverage = false

    if (campaignIds.has(campaign)) {
      matchedQualified += totals.qualified
      matchedWon += totals.won
      if (code !== null) addValue(code, totals, 'matched')
    } else {
      withoutSpend.push(campaign)
      unresolvedQualified += totals.qualified
      unresolvedWon += totals.won
      if (code !== null) addValue(code, totals, 'unresolved')
    }
  }
  // The saved totals of rows without a campaign hold both: those nobody knows and those that no ad brought.
  const known = broughtByNoAd(evidence), noAd = [...known].map(([currency, totals]) => ({ currency, totals }))
  const unresolved = evidence.unresolved.flatMap(({ currency, totals }) => {
    const less = known.get(currency)
    if (!less) return { currency, totals }
    const left = { qualified: totals.qualified - less.qualified, won: totals.won - less.won, booked: totals.booked - less.booked, net: totals.net - less.net }
    return Object.values(left).some(Boolean) ? { currency, totals: left } : []
  })
  for (const { currency, totals } of unresolved) {
    unresolvedQualified += totals.qualified
    unresolvedWon += totals.won
    addValue(currency, totals, 'unresolved')
  }
  for (const { currency, totals } of noAd) {
    noAdQualified += totals.qualified
    noAdWon += totals.won
    addValue(currency, totals, 'noAd')
  }

  const hasBooked = canCountBooked(evidence)
  const completeBooked = hasBooked && completeValueCoverage && !evidence.exceptions?.some(item => item.kind==='booked')
  const {refundRisk, foreignRefunds} = refunds(evidence, currency, campaignIds)
  // A receipt missing a date, an amount or both is absent from the total. Only its own campaign
  // loses its return and change, unless nobody knows which campaign it belongs to.
  const pending = new Set<string | null>(), pendingCurrencies = new Set<string | null>()
  for (const { pendingCampaign, amounts } of evidence.exceptions ?? []) {
    if (pendingCampaign === undefined) continue
    pending.add(pendingCampaign)
    // Even with a known campaign, a payment in another currency would go into
    // unresolved cash. A missing amount could be in any currency.
    if (pendingCampaign === 'none') continue
    if (!amounts.length) pendingCurrencies.add(null)
    for (const amount of amounts) pendingCurrencies.add(amount.currency)
  }
  const available = completeValueCoverage && !refundRisk && !evidence.noPayments &&
    !evidence.exceptions?.some(item => item.kind === 'net' && item.pendingCampaign === undefined)
  // A named ad can have ended before this month. Here its money is uncredited.
  // The multi-month reader can recognise that exact ID in another month.
  const inReport = (id: string | null) => id !== null && campaignIds.has(id)
  const uncreditedPending = [...pending].some(id => id !== 'none' && !inReport(id))
  const pendingFor = (campaign: string | null, code = currency) => pending.has(campaign) || (uncreditedPending && campaign !== 'none') ||
    (campaign === null && code !== currency && (pendingCurrencies.has(null) || pendingCurrencies.has(code)))
  const canCompareCash = (campaign: string | null, code = currency) => available && !pendingFor(campaign, code)
  const completeCash = available && !pending.size
  const hasCash = (campaign: string | null, code = currency) => counted.get(code)?.has(campaign)
  const cash = (campaign: string | null, net: number, code = currency) =>
    net === 0 && pendingFor(campaign, code) && !hasCash(campaign, code) ? null : net
  // Its customers paid, only not in the currency of the spend. While nothing is left in that one, nobody knows its return.
  const paidOtherwise = new Set(evidence.matches.flatMap(match => match.names && match.net && match.currency !== currency ? [match.names] : [])
    .filter(campaign => !attributed.get(campaign)?.totals.net))
  const returnOnSpend = ({ campaign, cost }: Spend, net: number | null) =>
    cost && !history.incompleteSpend && canCompareCash(campaign) && !paidOtherwise.has(campaign) &&
      attributed.get(campaign)?.currency === currency && net !== null ? net / cost : null
  const pendingMatch = uncreditedPending || [...pending].some(inReport)
  const received = (code: string) => {
    const { matched, unresolved, noAd } = values.get(code)!, total = matched.net + unresolved.net + noAd.net
    const seen = counted.get(code), matchedCash = seen && [...seen].some(inReport)
    return {
      matched: !matched.net && pendingMatch && !matchedCash ? null : matched.net,
      unresolved: !unresolved.net && pendingFor(null, code) && !seen?.has(null) ? null : unresolved.net,
      total: !total && pending.size && !seen?.size ? null : Number(total),
    }
  }
  const outcomes = (rows: Evidence['unresolved'], campaign: string | null) => rows.map(({currency,totals}) =>
    ({currency,totals:{...measured(evidence,totals),net:evidence.noPayments ? null : cash(campaign,totals.net,currency)}}))
  const leads = (count: number) => evidence.stages?.qualified === false ? null : count
  const wins = (count: number) => evidence.stages?.won === false ? null : count
  return { attributed, values, unresolved:outcomes(unresolved,null), noAd:outcomes(noAd,'none'), withoutSpend, paidOtherwise, foreignRefunds,
    pending, pendingFor, canCompareCash, hasCash, cash, received, returnOnSpend,
    hasBooked, completeBooked, completeCash, refundRisk, matchedQualified:leads(matchedQualified), unresolvedQualified:leads(unresolvedQualified),
    noAdQualified:leads(noAdQualified), qualified:leads(matchedQualified+unresolvedQualified+noAdQualified),
    matchedWon:wins(matchedWon), unresolvedWon:wins(unresolvedWon), won:wins(matchedWon+unresolvedWon+noAdWon) }
}

/** Campaigns that no sales record names, or only one in doubt. The report's zeros for them are defaults for its totals, not observations. */
export function unlinked({ campaigns, evidence }: Pick<Report, 'campaigns' | 'evidence'>): string[] {
  const linked = new Set(evidence.attributed.map(({ campaign }) => campaign))
  return campaigns.map(({ campaign }) => campaign).filter(campaign => !linked.has(campaign))
}

export function share(matched: bigint, unresolved: bigint): number | null {
  const total = matched + unresolved
  return matched >= 0n && unresolved >= 0n && total > 0n
    ? Number(matched) / Number(total)
    : null
}
