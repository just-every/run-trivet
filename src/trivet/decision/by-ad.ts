import { amount } from '../close/format.ts'
import { completeSum, idText } from '../model.ts'
import type { SavedMonth } from './look-back.ts'
import { either, money, nothing, perhaps, plus, type Range } from './unsettled.ts'

/** Money in another currency than the spend. No return can count it without an exchange rate. null if the file names no currency. */
type Other = { currency: string | null; micros: number }[]
interface Came { qualified: number | null; won: number | null; receivedMicros: number | null; owedMicros: number | null; otherReceived?: Other }
export interface NoAd extends Came { /** Figures that are not counted. Beside an ad only those that are its own or can be. */ inDoubt: number }
export interface Ad {
  campaign: string; name: string
  /** What it was called in earlier months, if that was something else. */
  formerNames?: string[]
  months: string[]
  spendMicros: number; spendIncomplete?: true
  /** null when no sales row names it, or a contributing file lacks that measure. */
  qualified: number | null; won: number | null; receivedMicros: number | null; owedMicros: number | null
  otherReceived?: Other
  /** At least one receipt that could belong to this ad needs a date or native amount. */
  pendingReceipts?: true
  /** receivedMicros is what is counted so far. These two hold it, the money in doubt and what names no ad, whatever that turns out to be. null if nobody knows. */
  receivedAtLeastMicros: number | null; receivedAtMostMicros: number | null
  /** What is counted so far for each unit of spend. null too if anything can still lower it, so it is never more than the ad brought. */
  returnOnSpend: number | null
  /** An order of this ad has a payment, a refund or a booked value in doubt. What is still to come on it is not in owedMicros. */
  owedInDoubt?: true
  /** The return once customers have also paid what they still owe. null if returnOnSpend is, or if owedMicros lacks an order. */
  returnOncePaid: number | null
  /** What names no ad in the months in which this one ran and in the month after. Any of it can belong to this ad. */
  nameNoAd: NoAd
  returnAtLeast: number | null; returnAtMost: number | null
  says: string
}
export interface Account {
  account: string; currency: string; from: string; to: string; months: number
  nameNoAd: NoAd
  /** Customers whose Campaign ID is "none": somebody asked, and no ad can claim them. */
  noAdBrought?: Came
  /** Campaigns that sales rows name and that have no spend in any of these months. */
  withoutSpend?: string[]
  ads: Ad[]; says: string
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`
const add = (values: number[]) => values.reduce((total, value) => total + value, 0)
/** Nobody knows the sum only if nobody knows any part of it. */
const sum = (values: (number | null)[]) => values.every(value => value === null) ? null : add(values.map(value => value ?? 0))
const cash = (currency: string | null, micros: number) => currency && /^[A-Z]{3}$/.test(currency) ? amount(currency)(micros) : 'an amount without a currency'

type Part = Pick<SavedMonth['uncredited'], 'qualified' | 'won' | 'owedMicros' | 'received'> & { noPayments?: boolean; pendingReceipts?: boolean }
function together(parts: Part[], currency: string): Came {
  const received = new Map<string | null, number>()
  for (const { currency, micros } of parts.flatMap(part => part.received)) received.set(currency, (received.get(currency) ?? 0) + micros)
  const otherReceived = [...received].flatMap(([code, micros]) => code !== currency && micros ? [{ currency: code, micros }] : [])
  return {
    qualified: completeSum(parts.map(part => part.qualified)), won: completeSum(parts.map(part => part.won)), receivedMicros: received.get(currency) ?? (parts.some(part => part.noPayments || part.pendingReceipts) ? null : 0),
    owedMicros: completeSum(parts.map(part => part.owedMicros)), ...(otherReceived.length ? { otherReceived } : {}),
  }
}
const less = ({ qualified, won, owedMicros, received }: Part): Part => ({
  qualified: qualified && -qualified, won: won && -won, owedMicros: owedMicros && -owedMicros, received: received.map(({ currency, micros }) => ({ currency, micros: -micros })),
})
/** What rows of these months say of these campaigns, although the campaign had no spend in that month or the money is in another currency. */
const named = (months: SavedMonth[], campaigns: ReadonlySet<string>) =>
  months.flatMap(month => (month.uncreditedByCampaign ?? []).filter(({ campaign }) => campaigns.has(campaign)).map(part => ({ ...part, noPayments: month.noPayments })))

const unassignedReceipt = ({ uncredited }: SavedMonth, ran: ReadonlySet<string>) =>
  uncredited.pendingReceipts || uncredited.pendingCampaigns?.some(id => !ran.has(id))

function noAd(months: SavedMonth[], ran: ReadonlySet<string>, currency: string, inDoubt: number): NoAd {
  const parts = months.map(month => ({ ...month.uncredited, pendingReceipts: unassignedReceipt(month, ran), noPayments: month.noPayments }))
  return { ...together([...parts, ...named(months, ran).map(less)], currency), inDoubt }
}

/** How far the sum of one ad can still move, by its own money in doubt and by what names no ad in its reach. */
function movable(campaign: string, all: SavedMonth[], reach: SavedMonth[], ran: ReadonlySet<string>, currency: string) {
  let range = nothing, inDoubt = 0, doubted = false, owedInDoubt = false
  const payments = new Map<number, Range>()
  for (const month of all) {
    // A campaign ID without any spend can be a damaged one of this ad. Then all that names it goes together.
    const strays = new Map<string, Range>(), stray = (id: string, more: Range) => strays.set(id, plus(strays.get(id) ?? nothing, more))
    for (const item of month.unsettled ?? []) {
      const lost = item.campaign !== null && item.campaign !== campaign
      if (item.campaign !== campaign && (!reach.includes(month) || lost && (item.campaign === 'none' || ran.has(item.campaign!)))) continue
      if (item.campaign === campaign) { doubted = true; owedInDoubt ||= !!item.owedInDoubt }
      // A payment that can belong to two months stands in both and is one payment.
      if (item.payment !== undefined) { payments.set(item.payment, either(payments.get(item.payment) ?? item, item)); continue }
      inDoubt += item.inDoubt
      if (lost) stray(item.campaign!, item)
      else range = plus(range, item)
    }
    if (reach.includes(month)) for (const part of month.uncreditedByCampaign ?? []) if (!ran.has(part.campaign))
      for (const { currency: paidIn, micros } of part.received) stray(part.campaign, money(micros, paidIn, currency))
    range = [...strays.values()].map(perhaps).reduce(plus, range)
  }
  return { range: [...payments.values()].reduce(plus, range), inDoubt: inDoubt + payments.size, doubted, owedInDoubt }
}

type Counted = Pick<Ad, 'receivedMicros' | 'receivedAtLeastMicros' | 'receivedAtMostMicros' | 'pendingReceipts'>
/** Show the limits for an incomplete receipt even when the lower limit is zero and no cash was measured. */
export const isOpen = (ad: Counted) => !!ad.pendingReceipts || ad.receivedAtLeastMicros !== (ad.receivedMicros ?? 0)
/** Whether it can have brought less than that. */
const canFall = (ad: Counted) => ad.receivedAtLeastMicros === null || ad.receivedAtLeastMicros < (ad.receivedMicros ?? 0)

/** What stands without an ad, in words, or nothing. */
function nameless({ qualified, won, receivedMicros, otherReceived = [] }: NoAd, currency: string, where = '') {
  const money = [...(receivedMicros ? [{ currency, micros: receivedMicros }] : []), ...otherReceived]
  const parts = [...(won ? [plural(won, 'order')] : []), ...money.map(item => cash(item.currency, item.micros)),
    ...(!won && !money.length && qualified ? [plural(qualified, 'qualified lead')] : [])]
  if (!parts.length) return ''
  const listed = [parts.slice(0, -1).join(', '), parts.at(-1)!].filter(Boolean).join(' and '), one = parts.length === 1 && (won || (money.length ? 1 : qualified)) === 1
  return `${listed[0].toUpperCase()}${listed.slice(1)}${where} ${one ? 'names' : 'name'} no ad`
}

function unnamed(missing: NoAd, currency: string, where: string) {
  const { inDoubt } = missing, none = nameless(missing, currency, ` in ${where}`)
  return [none && none + ' and can be its own.',
    inDoubt ? `${plural(inDoubt, 'figure')} in ${where} ${inDoubt === 1 ? 'is' : 'are'} in doubt and not counted.` : ''].filter(Boolean).join(' ')
}

/** What an ad can have brought, in words, if the counted money is not the least of it. */
function really({ receivedMicros: counted, receivedAtLeastMicros: least, receivedAtMostMicros: most }: Counted, currency: string) {
  const show = (micros: number) => cash(currency, micros)
  return `${counted === null ? '' : `${show(counted)} is counted so far. `}${least === null && most === null ? 'Nobody can say what really came in.'
    : `What really came in is ${least === null ? show(most!) + ' or less' : most === null ? show(least) + ' or more' : `between ${show(least)} and ${show(most)}`}.`}`
}

const monthAfter = (month: string) => new Date(Date.parse(month + '-01') + 31 * 86_400_000).toISOString().slice(0, 7)

function adOver(campaign: string, all: SavedMonth[], ran: ReadonlySet<string>, currency: string): Ad {
  const months = all.filter(month => month.campaigns.some(row => row.campaign === campaign))
  // People also write shortly after they saw an ad that has ended since.
  const after = new Set(months.map(({ month }) => monthAfter(month))), reach = all.filter(month => months.includes(month) || after.has(month.month))
  const where = reach.length > months.length ? 'its months and the month after' : 'its months'
  const rows = months.flatMap(month => month.campaigns.filter(row => row.campaign === campaign)), name = rows.at(-1)!.name
  const formerNames = [...new Set(rows.map(row => row.name))].filter(other => other && other !== name)
  // An order can come after its ad has ended. It is this ad's all the same.
  const parts = named(all, new Set([campaign])), later = together(parts, currency), { otherReceived } = later
  // Months with no link contribute no rows. A linked payment without CRM columns leaves that stage's total unknown.
  const linked = rows.filter(row => row.qualified !== null || row.won !== null || row.receivedMicros !== null || row.pendingReceipts)
  const counted = parts.length ? [...linked, later] : linked
  const count = (key: 'qualified' | 'won' | 'owedMicros') => counted.length ? completeSum(counted.map(row => row[key])) : null
  const spendMicros = sum(rows.map(row => row.spendMicros)) ?? 0, incomplete = months.some(month => month.incompleteSpend)
  const noPayments = [...months, ...parts].some(part => part.noPayments), openPayments = noPayments || reach.some(month => month.noPayments && month.uncredited.won)
  const { range, inDoubt, doubted, owedInDoubt } = movable(campaign, all, reach, ran, currency)
  const qualified = count('qualified'), won = count('won'), nameNoAd = noAd(reach, ran, currency, inDoubt), received = sum(counted.map(row => row.receivedMicros))
  // Another month's empty subtotal cannot fill a gap. A dated zero or offsetting
  // receipts in the spend currency can still establish what was counted.
  const pending = linked.some(row => row.pendingReceipts) || all.some(month => month.uncredited.pendingCampaigns?.includes(campaign)) ||
    reach.some(month => unassignedReceipt(month, ran))
  const measured = linked.some(row => row.receivedMicros || row.measuredZero) || parts.some(row => row.received.some(item => item.currency === currency))
  const receivedMicros = !received && !measured && (pending || otherReceived || noPayments) ? null : received
  const owing = pending && owedInDoubt ? sum(counted.map(row => row.owedMicros)) : count('owedMicros')
  const owedMicros = noPayments || (receivedMicros === null && !owing) ? null : owing
  const back = (micros: number | null) => micros === null || !spendMicros || incomplete ? null : micros / spendMicros
  // An unassigned payment and a different order's refund can cancel in the account total.
  const open = unnamed(nameNoAd, currency, where) || (range.leastMicros !== 0 || range.mostMicros !== 0 ? 'Some payments and refunds have no confirmed ad.' : '')
  const unfinished = months.filter(month => month.notFinished).length, known = counted.length > 0
  const base = receivedMicros ?? 0, total = (otherReceived ?? []).map(item => money(item.micros, item.currency, currency)).reduce(plus, plus({ leastMicros: base, mostMicros: base }, range))
  // Where a file has no payments, whole orders are missing. An order gives back no more than it brought, so they can only add.
  const bounds = { receivedAtLeastMicros: total.leastMicros, receivedAtMostMicros: openPayments ? null : total.mostMicros,
    ...(pending ? { pendingReceipts: true as const } : {}) }
  const falls = canFall({ receivedMicros, ...bounds })
  // A counted zero beside money in another currency is no return of zero.
  const elsewhere = !receivedMicros && !!otherReceived
  return {
    campaign, name, ...(formerNames.length ? { formerNames } : {}), months: months.map(({ month }) => month),
    spendMicros, ...(incomplete ? { spendIncomplete: true } : {}), qualified, won, receivedMicros, ...bounds, owedMicros, ...(owedInDoubt ? { owedInDoubt } : {}), ...(otherReceived ? { otherReceived } : {}),
    returnOnSpend: falls || elsewhere ? null : back(receivedMicros), returnOncePaid: falls || elsewhere || owedInDoubt || receivedMicros === null || owedMicros === null ? null : back(receivedMicros + owedMicros), nameNoAd,
    returnAtLeast: back(bounds.receivedAtLeastMicros), returnAtMost: back(bounds.receivedAtMostMicros),
    says: [!known ? `Nobody knows: ${doubted ? 'only sales rows in doubt name it' : 'no sales row names it'}.` : !falls && !pending && (open || otherReceived || noPayments) ? 'At least.' : '', open || (won !== null && nameNoAd.won !== null ? `Every order in ${where} has a known source.` : ''),
      known && (qualified === null || won === null) ? 'A sales file lacks ' + (qualified === null && won === null ? 'qualification and win dates.' : qualified === null ? 'qualification dates.' : 'win dates.') : '',
      isOpen({ receivedMicros, ...bounds }) ? really({ receivedMicros, ...bounds }, currency) : '',
      owedInDoubt ? 'Some balances are uncertain. Check the orders and payments before following up.' : '',
      otherReceived ? `Its customers also paid ${otherReceived.map(item => cash(item.currency, item.micros)).join(' and ')}, which is not in the return.` : '',
      noPayments ? 'The sales file has no payments, so nobody knows here what came in.' : '',
      unfinished ? `${unfinished === 1 ? 'One' : unfinished} of its months can still get leads and orders.` : ''].filter(Boolean).join(' '),
  }
}

/** The months as they stand now, added up for each ad. Months of another account or currency are never added together. */
export function byAd(all: SavedMonth[]): Account[] {
  const accounts = new Map<string, Map<string, SavedMonth>>()
  for (const month of all) {
    const key = JSON.stringify([month.account, month.currency]), months = accounts.get(key) ?? new Map<string, SavedMonth>()
    // Two comparisons of one month can both stand. The newer one counts, because its spend is the same money.
    if (!(months.get(month.month)?.recorded! > month.recorded)) months.set(month.month, month)
    accounts.set(key, months)
  }
  return [...accounts.values()].map(saved => {
    const months = [...saved.values()].sort((a, b) => a.month < b.month ? -1 : 1), { account, currency } = months[0]
    const ran = new Set(months.flatMap(month => month.campaigns.map(row => row.campaign)))
    // What is certain decides the order, so an ad does not come first with money it may have to give back.
    const sure = ({ receivedMicros, receivedAtLeastMicros }: Ad) => receivedMicros === null ? -Infinity : receivedAtLeastMicros ?? -Infinity
    const ads = [...ran].map(campaign => adOver(campaign, months, ran, currency))
      .sort((a, b) => sure(b) - sure(a) || (b.receivedMicros ?? -Infinity) - (a.receivedMicros ?? -Infinity) || b.spendMicros - a.spendMicros)
    const withoutSpend = [...new Set(months.flatMap(month => (month.uncreditedByCampaign ?? []).map(({ campaign }) => campaign)))].filter(campaign => !ran.has(campaign))
    const again = months.flatMap(month => (month.unsettled ?? []).flatMap(item => item.payment ?? [])), twice = again.length - new Set(again).size
    const missing = noAd(months, ran, currency, add(months.map(month => month.withheld)) - twice)
    const missingSource = months.some(month => month.unsettled?.some(item => item.campaign === null && !item.inDoubt && (item.leastMicros !== 0 || item.mostMicros !== 0)))
    const none = nameless(missing, currency) || (missingSource ? 'Some payments and refunds name no ad' : '')
    // One ad paid back most only if its least exceeds the most of every other one.
    const best = ads.filter(ad => ad.returnAtLeast! > 0).sort((a, b) => b.returnAtLeast! - a.returnAtLeast!)[0], fall = ads.filter(canFall).length
    const open = !best || ads.some(ad => ad !== best && (ad.returnAtMost === null ? ad.spendMicros || ad.spendIncomplete : ad.returnAtMost >= best.returnAtLeast!))
    const steps = [none && 'find out which ads those customers came from', missing.inDoubt && 'settle the figures in doubt'].filter(Boolean).join(' and ')
    const without = months.flatMap(month => month.noAdBrought ? [{ ...month.noAdBrought, noPayments: month.noPayments }] : [])
    return {
      account, currency, from: months[0].month, to: months.at(-1)!.month, months: months.length, nameNoAd: missing,
      ...(without.length ? { noAdBrought: together(without, currency) } : {}), ...(withoutSpend.length ? { withoutSpend } : {}), ads,
      says: [none ? `${none}${withoutSpend.length ? ` of these months. Some of it names ${withoutSpend.map(idText).join(', ')}, which has no spend here` : ''}.` : missing.won === null ? 'A sales file has no won dates.' : missing.inDoubt ? ''
        : without.length ? 'Every order names an ad, or is known to have come without one.' : 'Every order names an ad.',
      missing.inDoubt ? `${plural(missing.inDoubt, 'figure')} ${missing.inDoubt === 1 ? 'is' : 'are'} in doubt and not counted.` : '',
      fall ? `${fall < ads.length ? `${fall} of ${ads.length} ads` : ads.length === 1 ? 'The ad' : 'Every ad'} can have brought less than is counted.`
        : none ? 'Every figure of an ad is the least it can be.' : ads.some(ad => ad.nameNoAd.inDoubt) ? 'An ad can have brought more than it shows.' : '',
      steps && open ? `${ads.length > 1 ? 'These figures do not show which ad paid back most. ' : ''}${steps[0].toUpperCase()}${steps.slice(1)} before you stop, keep or raise one.` : '',
      ads.some(ad => ad.otherReceived) ? 'Some customers paid in another currency than the ads cost. No return counts that money.' : '',
      months.some(month => month.pendingReceipts) ? 'A receipt is incomplete. Check its payment date, signed amount and currency.' : '',
      months.some(month => month.noPayments) ? 'A sales file without payments cannot show what an ad paid back.' : ''].filter(Boolean).join(' '),
    }
  })
}
