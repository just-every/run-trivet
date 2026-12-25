import { amount } from '../close/format.ts'
import { idText } from '../model.ts'
import type { SavedMonth } from './look-back.ts'

/** Money in another currency than the spend. No return can count it without an exchange rate. null if the file names no currency. */
type Other = { currency: string | null; micros: number }[]
interface Came { qualified: number; won: number; /** null if nobody knows, because a sales file has no payments. */ receivedMicros: number | null; owedMicros: number | null; otherReceived?: Other }
export interface NoAd extends Came { inDoubt: number }
export interface Ad {
  campaign: string; name: string
  /** What it was called in earlier months, if that was something else. */
  formerNames?: string[]
  months: string[]
  spendMicros: number; spendIncomplete?: true
  /** null when no sales row of any of its months names it. That is not a count of zero. */
  qualified: number | null; won: number | null; receivedMicros: number | null; owedMicros: number | null
  otherReceived?: Other
  returnOnSpend: number | null
  /** The return once customers have also paid what they still owe. */
  returnOncePaid: number | null
  /** What names no ad in the months in which this one ran and in the month after. Any of it can belong to this ad. */
  nameNoAd: NoAd
  /** The return if all of that were this ad's. */
  returnAtMost: number | null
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

type Part = Pick<SavedMonth['uncredited'], 'qualified' | 'won' | 'owedMicros' | 'received'> & { noPayments?: boolean }
function together(parts: Part[], currency: string): Came {
  const received = new Map<string | null, number>()
  for (const { currency, micros } of parts.flatMap(part => part.received)) received.set(currency, (received.get(currency) ?? 0) + micros)
  const otherReceived = [...received].flatMap(([code, micros]) => code !== currency && micros ? [{ currency: code, micros }] : [])
  return {
    qualified: add(parts.map(part => part.qualified)), won: add(parts.map(part => part.won)), receivedMicros: received.get(currency) || (parts.some(part => part.noPayments) ? null : 0),
    owedMicros: parts.some(part => part.owedMicros === null) ? null : add(parts.map(part => part.owedMicros!)), ...(otherReceived.length ? { otherReceived } : {}),
  }
}
const less = ({ qualified, won, owedMicros, received }: Part): Part => ({
  qualified: -qualified, won: -won, owedMicros: owedMicros && -owedMicros, received: received.map(({ currency, micros }) => ({ currency, micros: -micros })),
})
/** What rows of these months say of these campaigns, although the campaign had no spend in that month or the money is in another currency. */
const named = (months: SavedMonth[], campaigns: ReadonlySet<string>) =>
  months.flatMap(month => (month.uncreditedByCampaign ?? []).filter(({ campaign }) => campaigns.has(campaign)).map(part => ({ ...part, noPayments: month.noPayments })))

function noAd(months: SavedMonth[], ran: ReadonlySet<string>, currency: string): NoAd {
  return { ...together([...months.map(month => ({ ...month.uncredited, noPayments: month.noPayments })),...named(months, ran).map(less)], currency), inDoubt: add(months.map(month => month.withheld)) }
}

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
  const count = (key: 'qualified' | 'won' | 'receivedMicros') => sum([...rows.map(row => row[key]), ...(parts.length ? [later[key]] : [])])
  const spendMicros = sum(rows.map(row => row.spendMicros)) ?? 0, incomplete = months.some(month => month.incompleteSpend)
  const noPayments = [...months, ...parts].some(part => part.noPayments), openPayments = noPayments || reach.some(month => month.noPayments && month.uncredited.won)
  const qualified = count('qualified'), won = count('won'), nameNoAd = noAd(reach, ran, currency), received = count('receivedMicros')
  // Nothing in this currency is no zero as long as the customers paid in another one, or the file does not say what they paid.
  const receivedMicros = !received && (otherReceived || noPayments) ? null : received
  const owedMicros = receivedMicros === null || noPayments || later.owedMicros === null ? null : (sum(rows.map(row => row.owedMicros)) ?? 0) + later.owedMicros
  const back = (micros: number | null) => micros === null || !spendMicros || incomplete ? null : micros / spendMicros
  const open = unnamed(nameNoAd, currency, where), unfinished = months.filter(month => month.notFinished).length, known = won !== null || receivedMicros !== null
  return {
    campaign, name, ...(formerNames.length ? { formerNames } : {}), months: months.map(({ month }) => month),
    spendMicros, ...(incomplete ? { spendIncomplete: true } : {}), qualified, won, receivedMicros, owedMicros, ...(otherReceived ? { otherReceived } : {}),
    returnOnSpend: back(receivedMicros), returnOncePaid: back(receivedMicros === null || owedMicros === null ? null : receivedMicros + owedMicros), nameNoAd,
    returnAtMost: openPayments || otherReceived || nameNoAd.otherReceived ? null : back((receivedMicros ?? 0) + Math.max(0, nameNoAd.receivedMicros ?? 0)),
    says: [!known ? 'Nobody knows: no sales row names it.' : open || otherReceived || noPayments ? 'At least.' : '', open || (known ? `Every order in ${where} has a known source.` : ''),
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
    const ads = [...ran].map(campaign => adOver(campaign, months, ran, currency))
      .sort((a, b) => (b.receivedMicros ?? -1) - (a.receivedMicros ?? -1) || b.spendMicros - a.spendMicros)
    const withoutSpend = [...new Set(months.flatMap(month => (month.uncreditedByCampaign ?? []).map(({ campaign }) => campaign)))].filter(campaign => !ran.has(campaign))
    const missing = noAd(months, ran, currency), none = nameless(missing, currency), best = ads.filter(ad => ad.returnOnSpend).sort((a, b) => b.returnOnSpend! - a.returnOnSpend!)[0]
    const open = !best || ads.some(ad => ad !== best && (ad.returnAtMost === null ? ad.spendMicros : ad.returnAtMost > best.returnOnSpend!))
    const without = months.flatMap(month => month.noAdBrought ? [{ ...month.noAdBrought, noPayments: month.noPayments }] : [])
    return {
      account, currency, from: months[0].month, to: months.at(-1)!.month, months: months.length, nameNoAd: missing,
      ...(without.length ? { noAdBrought: together(without, currency) } : {}), ...(withoutSpend.length ? { withoutSpend } : {}), ads,
      says: [none ? `${none}${withoutSpend.length ? ` of these months. Some of it names ${withoutSpend.map(idText).join(', ')}, which has no spend here` : ''}. Every figure of an ad is the least it can be.${
        open ? ' These figures do not show which ad paid back most. Find out which ads those customers came from before you stop, keep or raise one.' : ''}`
        : missing.inDoubt ? 'Some figures are in doubt and not counted, so an ad can have brought more than it shows.'
          : without.length ? 'Every order names an ad, or is known to have come without one.' : 'Every order names an ad.',
      ads.some(ad => ad.otherReceived) ? 'Some customers paid in another currency than the ads cost. No return counts that money.' : '',
      months.some(month => month.noPayments) ? 'A sales file without payments cannot show what an ad paid back.' : ''].filter(Boolean).join(' '),
    }
  })
}
