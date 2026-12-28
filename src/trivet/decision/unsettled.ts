import { accountId } from '../account.ts'
import { parseCsv } from '../csv.ts'
import { orderKey } from '../evidence/owed.ts'
import { withoutAd } from '../evidence/reconcile.ts'
import { attribution, noAdBrought, scoping, type ScopedRow } from '../evidence/scope.ts'
import { day, micros, readSource } from '../evidence/source.ts'
import type { Report, Submission, ValueException } from '../model.ts'

/** The least and the most that some money comes to, in the currency of the spend. null where nobody knows. */
export interface Range { leastMicros: number | null; mostMicros: number | null }
/** What the sum of an ad does not hold, although it can change it. */
export interface Unsettled extends Range {
  /** The campaign these rows name, "none" if no ad brought the customer, null if nobody knows the ad. Then the range is what one ad can have of it. */
  campaign: string | null
  /** How many figures of the month are in doubt and not counted. */
  inDoubt: number
  /** Set if one of them is a payment, a refund or a booked value. Then nobody knows what is still to come on its order, and it is not in what is owed. */
  owedInDoubt?: true
  /** Set if the payment can belong to another month too. The same number in two months is the same payment. */
  payment?: number
}

export const nothing: Range = { leastMicros: 0, mostMicros: 0 }
const both = (a: number | null, b: number | null, join: (a: number, b: number) => number) => a === null || b === null ? null : join(a, b)
/** Both of them. */
export const plus = (a: Range, b: Range): Range => ({
  leastMicros: both(a.leastMicros, b.leastMicros, (x, y) => x + y), mostMicros: both(a.mostMicros, b.mostMicros, (x, y) => x + y),
})
/** One or the other. */
export const either = (a: Range, b: Range): Range => ({ leastMicros: both(a.leastMicros, b.leastMicros, Math.min), mostMicros: both(a.mostMicros, b.mostMicros, Math.max) })
/** This money or none of it. */
export const perhaps = (range: Range) => either(range, nothing)

/** Money in another currency adds nothing to the sum. Without an exchange rate nobody knows how far it moves the return, only which way. */
export const money = (amount: number, currency: string | null, spent: string): Range => currency === spent ? { leastMicros: amount, mostMicros: amount }
  : { leastMicros: amount < 0 || !currency ? null : 0, mostMicros: amount > 0 || !currency ? null : 0 }

/** What a withheld payment or refund comes to once somebody settles it. */
function withheld({ reason, amounts }: ValueException, rows: ScopedRow[], { currency, asOf }: Report['period']): Range {
  // An amount that is missing or cannot be read can be a payment as well as a refund.
  if (!amounts.length || !rows.length || rows.some(({ source }) => source.amount && micros(source.amount) === null)) return { leastMicros: null, mostMicros: null }
  const range = amounts.map(item => money(item.micros, item.currency, currency)).reduce(either)
  // Rows that differ only in the amount say that the money moved. In every other case it can also be a copy of a counted payment, or not count here.
  const dates = rows.flatMap(({ source }) => source.paid ? [day(source.paid)] : [])
  const moved = reason.startsWith('Conflicting amount ') && new Set(dates).size === 1 &&
    dates.every(paid => paid <= day(asOf) && rows.every(row => row.interactions.every(wrote => paid >= wrote)))
  return moved ? range : perhaps(range)
}

/**
 * The money of a month that can still change what an ad shows: figures that the comparison withholds, and orders that name no ad.
 * One order goes to one ad with all its payments and refunds, so it is one sum. `payments` numbers the receipts of all months that are read together.
 */
export function unsettled({ period, history, evidence }: Report, input: () => Submission, payments: Map<string, number>, uncertain: ReadonlySet<string | null>): Unsettled[] {
  const doubts = [...evidence.exceptions ?? [], ...(evidence.withheldQualified ?? []).map(item => ({ ...item, kind: 'qualified' as const }))]
  const ran = new Set(history.campaigns.map(({ campaign }) => campaign)), account = accountId(period.account)
  // The comparison keeps the numbers of these rows. Whose they are stands in the sales file that was saved with it.
  const rows = doubts.length ? readSource(parseCsv(input().evidenceCsv)).rows : [], numbered = new Map(rows.map(row => [row.row, row]))
  const read = scoping(rows, { ...period, account })
  const known = new Map<string, Unsettled>(), orders = new Map<string, Range>(), several: Unsettled[] = []
  const note = (campaign: string | null, inDoubt: number, range: Range, owed = false) => {
    const key = JSON.stringify(campaign), before = known.get(key) ?? { campaign, inDoubt: 0, ...nothing }
    known.set(key, { campaign, inDoubt: before.inDoubt + inDoubt, ...(owed || before.owedInDoubt ? { owedInDoubt: true } : {}), ...plus(before, range) })
  }

  for (const campaign of uncertain) note(campaign, 0, nothing, true)
  const add = (order: string, range: Range) => orders.set(order, plus(orders.get(order) ?? nothing, range))

  for (const match of evidence.matches)
    if (match.net && !match.names && !withoutAd(match) && (match.campaign === null || !ran.has(match.campaign))) add(orderKey(match), money(match.net, match.currency || null, period.currency))

  for (const doubt of doubts) {
    const its = doubt.rows.flatMap(row => numbered.has(row) ? [read(numbered.get(row)!)] : [])
    // Keep the receipt's attribution, including an unknown ad when the inquiry came after the sale.
    let campaign = doubt.kind === 'net' ? doubt.pendingCampaign : undefined
    if (campaign === undefined) {
      // For other disputes, a day in doubt can still leave the ad known.
      const basis = attribution(its.map(row => ({ ...row, cohort: 'selected' as const })), account, ran)
      campaign = basis.reason === noAdBrought ? 'none' : basis.campaign ?? basis.names ?? null
    }
    if (doubt.kind !== 'net') { note(campaign, 1, nothing, doubt.kind === 'booked'); continue }
    const range = withheld(doubt, its, period), [receipt] = its.flatMap(row => row.source.receipt || [])
    if (receipt && its.some(row => row.cohort !== 'selected')) {
      const key = JSON.stringify([account, receipt])
      if (!payments.has(key)) payments.set(key, payments.size + 1)
      several.push({ campaign, inDoubt: 1, owedInDoubt: true, payment: payments.get(key)!, ...perhaps(range) })
    } else if (campaign !== null) note(campaign, 1, range, true)
    else {
      const places = [...new Set(its.map(({ source, paymentDeal }) => orderKey({ ...source, linkedDeal: paymentDeal })))]
      add(places.length === 1 ? places[0] : 'rows ' + doubt.rows.join(), range)
      note(null, 1, nothing, true)
    }
  }
  if (orders.size) note(null, 0, [...orders.values()].map(perhaps).reduce(plus))
  return [...known.values(), ...several].filter(item => item.inDoubt || item.owedInDoubt || item.leastMicros !== 0 || item.mostMicros !== 0)
}
