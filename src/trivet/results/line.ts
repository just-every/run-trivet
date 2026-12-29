import type { Campaign } from '../adbuy/store.ts'
import type { spendWindow } from '../adbuy/spend.ts'
import { currencyDigits, decimal as spentText } from '../adbuy/spec.ts'
import { quote } from '../quote.ts'
import type { orderSums, OrderSum } from './orders.ts'
import type { SavedSpend } from './saved.ts'
import { tagKey, type Visits } from './visits.ts'
import { ToolRefusal } from '../../modules/agent-door/index.ts'

const definition = 'One line per advert or letter, by the utm_source and utm_campaign its link carries. An order is on a line because it carries that label, or because it is a later payment without one and its buyer’s first order carries it. '
  + 'inheritedPayments counts those later payments and keptInherited is their part of kept, already included. Take it off kept for the money that came with the label itself. '
  + 'A label does not prove that the advert caused it. Orders count on the company day they were paid, refunds on the order they belong to, whenever the money went back. '
  + 'buyers are first orders not refunded in full. A later payment by the same buyer is money on the line, never another buyer. oneBuyerCost is spent divided by buyers. '
  + 'requests are visits in which the request goal was counted on the website, so someone who only wrote by mail is not in it. '
  + 'moreLines counts labels left out of lines. For recorded labelled receipts, add omittedOrders.money to the displayed amounts once per currency. Keep unknownSource separate and check gaps for missing orders. '
  + 'Amounts in different currencies are never converted or added together. null is unknown, never zero.'

/** Exact decimal text for whole smallest units. */
function decimal(minor: number, currency: string) {
  if (!Number.isSafeInteger(minor)) throw new ToolRefusal('amount_out_of_range', 'A total is too large to state exactly. Narrow the window.')
  const digits = currencyDigits(currency), plain = String(Math.abs(minor)).padStart(digits + 1, '0')
  return (minor < 0 ? '-' : '') + (digits ? plain.slice(0, -digits) + '.' + plain.slice(-digits) : plain)
}

/** `keptInherited` is the part of `kept` from later payments that have no label of their own and took their first order's. */
function moneyOf(sums: OrderSum[]) {
  return [...new Set(sums.map(row => row.currency))].sort().map(currency => {
    const rows = sums.filter(row => row.currency === currency)
    const of = (field: 'paid' | 'refunded', from = rows) => from.reduce((sum, row) => sum + row[field], 0)
    const paid = of('paid'), refunded = of('refunded'), inherited = rows.filter(row => row.inherited)
    return {currency, received: decimal(paid, currency), refunded: decimal(refunded, currency), kept: decimal(paid - refunded, currency),
      keptInherited: decimal(of('paid', inherited) - of('refunded', inherited), currency)}
  })
}
function orderFigures(sums: OrderSum[]) {
  const count = (later: number, field: 'orders' | 'undone') => sums.reduce((sum, row) => row.later === later ? sum + row[field] : sum, 0)
  return {paidOrders: count(0, 'orders') + count(1, 'orders'), buyers: count(0, 'orders') - count(0, 'undone'),
    laterPayments: count(1, 'orders'), inheritedPayments: sums.reduce((sum, row) => row.inherited ? sum + row.orders : sum, 0),
    refundedInFull: count(0, 'undone') + count(1, 'undone'), money: moneyOf(sums)}
}
const noOrders = {paidOrders: null, buyers: null, laterPayments: null, inheritedPayments: null, refundedInFull: null, money: null}

const many = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`
const listed = (rows: {currency: string}[], amount: (row: never) => string) => rows.map(row => `${amount(row as never)} ${row.currency}`).join(' and ')
type Money = ReturnType<typeof moneyOf>[number]

function orderWords(figures: ReturnType<typeof orderFigures>) {
  const {money, paidOrders, laterPayments, refundedInFull} = figures
  return `${many(paidOrders, 'paid order')}${paidOrders ? ` (${[many(figures.buyers, 'buyer'), ...(laterPayments ? [many(laterPayments, 'later payment')] : []),
    ...(refundedInFull ? [`${refundedInFull} refunded in full`] : [])].join(', ')}), received ${listed(money, (row: Money) => row.received)}${
    money.some(row => Number(row.refunded)) ? `, gave back ${listed(money.filter(row => Number(row.refunded)), (row: Money) => row.refunded)}` : ''}` : ''}`
}

/** Names the part of a line that came without its label, so that it is not read as money the label brought in. */
const inheritedWords = ({inheritedPayments, money}: ReturnType<typeof orderFigures>) => !inheritedPayments ? ''
  : `. ${many(inheritedPayments, 'later payment')} came without a label and ${inheritedPayments === 1 ? 'is' : 'are'} here through the first order, ${
    listed(money.filter(row => Number(row.keptInherited)), (row: Money) => row.keptInherited) || 'nothing'} of the money kept`

export interface Evidence {
  campaigns: Campaign[]; from: string
  spend: Awaited<ReturnType<typeof spendWindow>>
  visits: Visits | null
  orders: Awaited<ReturnType<typeof orderSums>>
  /** Orders have arrived since before the window began. Without that, none is not zero, and buyers cannot be set against the spend. */
  wholeOrders: boolean
}
const mostLines = 200
/** Labels and names come from links, orders and forms. One that is not plain is quoted, so that it cannot pass for part of a sentence. */
export const word = (value: string) => /^[\w./+-]+$/.test(value) ? value : quote(value)

/** Every label with something in the window, the ones bought here first. */
export function rankedLabels({campaigns, from, spend, visits, orders}: Evidence) {
  const labels = new Map<string, {source: string | null; campaign: string | null; bought: Campaign[]}>()
  const at = (source: string | null, campaign: string | null) => {
    const key = tagKey(source, campaign)
    if (!labels.has(key)) labels.set(key, {source, campaign, bought: []})
    return labels.get(key)!
  }
  for (const row of campaigns) at(row.source, row.key).bought.push(row)
  for (const row of orders.sums) if (row.source) at(row.source, row.campaign)
  // A goal can identify a label beyond the last page of visits.
  for (const counts of [visits?.visits, visits?.requests]) for (const key of counts?.keys() ?? []) {
    const [source, campaign] = JSON.parse(key) as [string, string | null]
    if (campaign) at(source, campaign)
  }
  const ranked = [...labels].map(([key, label]) => {
    const sums = orders.sums.filter(row => tagKey(row.source, row.campaign) === key)
    return {key, ...label, sums, rows: spend.rows.filter(row => row.source === label.source && row.campaign === label.campaign),
      paid: sums.reduce((sum, row) => sum + row.orders, 0), visited: visits?.visits.get(key) ?? visits?.requests?.get(key) ?? 0}
  }).filter(({bought, rows, visited, sums}) => !bought.length || visited || sums.length || rows.some(row => row.spendMicros)
    || bought.some(row => row.created >= from || row.status !== 'stopped'))
    .sort((a, b) => Number(b.bought.length > 0) - Number(a.bought.length > 0) || b.paid - a.paid || b.visited - a.visited || a.key.localeCompare(b.key))
  const omitted = ranked.slice(mostLines)
  return {labels: ranked.slice(0, mostLines), more: omitted.length, omittedSums: omitted.flatMap(label => label.sums)}
}

export function resultLines({spend, visits, orders, wholeOrders}: Evidence, {labels, more, omittedSums}: ReturnType<typeof rankedLabels>, saved: Map<string, SavedSpend>) {
  const unconfirmed = new Set('coverage' in spend ? spend.coverage?.unconfirmed ?? [] : [])
  const knownOrders = (sums: OrderSum[]) => wholeOrders || sums.length ? orderFigures(sums) : null
  const lines = labels.map(({key, source, campaign, bought, sums, rows}) => {
    const figures = knownOrders(sums) ?? noOrders
    const partly = bought.some(row => unconfirmed.has(row.id))
    // A campaign bought here has the network's figure and no other, so a saved month that holds it too adds nothing.
    const outside = bought.length ? undefined : saved.get(key), kept = outside && 'micros' in outside ? outside : null
    const costs = kept ? [{currency: kept.currency, micros: kept.micros}]
      : bought.length && !partly ? rows.flatMap(row => row.spendMicros === null ? [] : [{currency: row.currency, micros: row.spendMicros}]) : []
    // One currency without a figure leaves the whole line unknown rather than short.
    const spent = costs.length && (kept || costs.length === rows.length) ? costs.map(row => ({currency: row.currency, amount: spentText(row.micros, row.currency)})) : null
    const requests = visits?.requests?.get(key) ?? (visits?.requestsCovered.has(source!) ? 0 : null)
    const visited = visits?.visits.get(key) ?? (!requests && visits?.covered.has(source!) ? 0 : null)
    // Rounded only here, half a smallest unit up.
    const cost = spent?.length === 1 && figures.buyers && wholeOrders
      ? {currency: spent[0].currency, amount: decimal(Math.round(costs[0].micros / 10 ** (6 - currencyDigits(spent[0].currency)) / figures.buyers), spent[0].currency)} : null
    const name = bought[0]?.spec.name ?? null
    const why = outside && 'why' in outside ? outside.why : !bought.length ? 'Trivet did not buy this one, so what it cost is unknown here'
      : partly ? 'the ad network has not confirmed a purchase under this label' : rows.length ? 'the ad network has no figure for these days yet' : 'the ad network gave no spend'
    const label = `${word(source!)} / ${campaign === null ? 'no campaign name' : word(campaign)}`
    const says = `${name ? `${quote(name)} (${label})` : label}: `
      + [spent ? `spent ${listed(spent, (row: {amount: string}) => row.amount)}${kept ? ` by the saved months of ad account ${word(kept.account)}` : ''}` : `spend unknown, because ${why}`,
        visited === null ? 'visits unknown' : many(visited, 'visit'), requests === null ? 'requests unknown' : many(requests, 'request'),
        figures.paidOrders === null ? 'paid orders unknown' : orderWords(figures as ReturnType<typeof orderFigures>)].join('; ')
      + (figures.paidOrders === null ? '' : inheritedWords(figures as ReturnType<typeof orderFigures>)) + '. ' + (cost ? `One buyer cost ${cost.amount} ${cost.currency}.` : figures.buyers === 0 && spent && wholeOrders ? 'No buyer yet, so no cost for one.'
        : figures.buyers !== null && !wholeOrders ? 'Earlier orders can be missing, so what one buyer cost is unknown.' : 'What one buyer cost is unknown.')
    return {source, campaign, name, boughtHere: bought.length > 0, spent, spentFrom: !spent ? null : kept ? 'saved_months' as const : 'ad_network' as const,
      visits: visited, requests, ...figures, oneBuyerCost: cost, says}
  })
  const loose = knownOrders(orders.sums.filter(row => !row.source))
  return {
    definition, lines, moreLines: more, omittedOrders: knownOrders(omittedSums),
    unknownSource: loose && {...loose, says: loose.paidOrders
      ? `${orderWords(loose)} came without a label. They belong to no line and are not shared out, so any line can be short by some of them.` : 'Every order has a label, its own or that of its first order.',
      orders: orders.loose.map(({reference, paidAt, currency, amount, refunded, later}) =>
        ({paidAt, currency, amount: decimal(amount, currency), refunded: decimal(refunded, currency), laterPayment: Boolean(later), reference})),
      moreOrders: loose.paidOrders - orders.loose.length},
  }
}
