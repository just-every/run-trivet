import { amount } from '../close/format.ts'
import type { SavedMonth } from './look-back.ts'

export interface Ad {
  campaign: string; name: string
  /** What it was called in earlier months, if that was something else. */
  formerNames?: string[]
  months: string[]
  spendMicros: number; spendIncomplete?: true
  /** null when no sales row of any of its months names it. That is not a count of zero. */
  qualified: number | null; won: number | null; receivedMicros: number | null; owedMicros: number | null
  returnOnSpend: number | null
  /** The return once customers have also paid what they still owe. */
  returnOncePaid: number | null
  /** What names no ad in the months in which this one ran. Any of it can belong to this ad. */
  nameNoAd: NoAd
  /** The return if all of that were this ad's. */
  returnAtMost: number | null
  says: string
}
export interface NoAd { qualified: number; won: number; receivedMicros: number; owedMicros: number; inDoubt: number }
/** noAdBrought holds the customers whose Campaign ID is "none": somebody asked, and no ad can claim them. */
export interface Account { account: string; currency: string; from: string; to: string; months: number; nameNoAd: NoAd; noAdBrought?: SavedMonth['noAdBrought']; ads: Ad[]; says: string }

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`
const sum = (values: (number | null)[]) => values.every(value => value === null) ? null : values.reduce<number>((total, value) => total + (value ?? 0), 0)

function noAd(months: SavedMonth[]): NoAd {
  return {
    qualified: months.reduce((total, { uncredited }) => total + uncredited.qualified, 0),
    won: months.reduce((total, { uncredited }) => total + uncredited.won, 0),
    receivedMicros: months.reduce((total, { uncredited, currency }) => total + (uncredited.received.find(item => item.currency === currency)?.micros ?? 0), 0),
    owedMicros: months.reduce((total, { uncredited }) => total + uncredited.owedMicros, 0),
    inDoubt: months.reduce((total, { withheld }) => total + withheld, 0),
  }
}

function without(months: SavedMonth[]) {
  const some = months.flatMap(month => month.noAdBrought ?? [])
  return some.length ? some.reduce((a, b) => ({ qualified: a.qualified + b.qualified, won: a.won + b.won, receivedMicros: a.receivedMicros + b.receivedMicros, owedMicros: a.owedMicros + b.owedMicros })) : undefined
}

/** What stands without an ad, in words, or nothing. */
function nameless({ qualified, won, receivedMicros }: NoAd, currency: string, where = '') {
  const parts = [...(won ? [plural(won, 'order')] : []), ...(receivedMicros ? [amount(currency)(receivedMicros)] : []),
    ...(!won && !receivedMicros && qualified ? [plural(qualified, 'qualified lead')] : [])]
  return parts.length ? `${parts.join(' and ')}${where} ${parts.length === 1 && (won ? won === 1 : receivedMicros || qualified === 1) ? 'names' : 'name'} no ad` : ''
}

function unnamed(missing: NoAd, currency: string) {
  const { inDoubt } = missing, none = nameless(missing, currency, ' in its months')
  return [none && none + ' and can be its own.',
    inDoubt ? `${plural(inDoubt, 'figure')} in its months ${inDoubt === 1 ? 'is' : 'are'} in doubt and not counted.` : ''].filter(Boolean).join(' ')
}

function adOver(campaign: string, months: SavedMonth[], currency: string): Ad {
  const rows = months.flatMap(month => month.campaigns.filter(row => row.campaign === campaign)), name = rows.at(-1)!.name
  const formerNames = [...new Set(rows.map(row => row.name))].filter(other => other && other !== name)
  const spendMicros = sum(rows.map(row => row.spendMicros)) ?? 0, incomplete = months.some(month => month.incompleteSpend)
  const receivedMicros = sum(rows.map(row => row.receivedMicros)), owedMicros = sum(rows.map(row => row.owedMicros)), won = sum(rows.map(row => row.won)), nameNoAd = noAd(months)
  const back = (micros: number | null) => micros === null || !spendMicros || incomplete ? null : micros / spendMicros
  const open = unnamed(nameNoAd, currency), unfinished = months.filter(month => month.notFinished).length
  const known = won !== null || receivedMicros !== null
  return {
    campaign, name, ...(formerNames.length ? { formerNames } : {}), months: months.map(({ month }) => month),
    spendMicros, ...(incomplete ? { spendIncomplete: true } : {}),
    qualified: sum(rows.map(row => row.qualified)), won, receivedMicros, owedMicros,
    returnOnSpend: back(receivedMicros), returnOncePaid: back(receivedMicros === null ? null : receivedMicros + (owedMicros ?? 0)), nameNoAd, returnAtMost: back((receivedMicros ?? 0) + Math.max(0, nameNoAd.receivedMicros)),
    says: [known ? open && 'At least.' : 'Nobody knows: no sales row names it.', open || (known ? 'No order in its months is without a known source.' : ''),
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
    const months = [...saved.values()].sort((a, b) => a.month < b.month ? -1 : 1), { account, currency } = months[0], campaigns = new Set(months.flatMap(month => month.campaigns.map(row => row.campaign)))
    const ads = [...campaigns].map(campaign => adOver(campaign, months.filter(month => month.campaigns.some(row => row.campaign === campaign)), currency))
      .sort((a, b) => (b.receivedMicros ?? -1) - (a.receivedMicros ?? -1) || b.spendMicros - a.spendMicros)
    const missing = noAd(months), best = ads.filter(ad => ad.returnOnSpend).sort((a, b) => b.returnOnSpend! - a.returnOnSpend!)[0]
    const open = !best || ads.some(ad => ad !== best && ad.returnAtMost! > best.returnOnSpend!), none = nameless(missing, currency), noAdBrought = without(months)
    return {
      account, currency, from: months[0].month, to: months.at(-1)!.month, months: months.length, nameNoAd: missing, ...(noAdBrought ? { noAdBrought } : {}), ads,
      says: none ? `${none}. Every figure of an ad is the least it can be.${
        open ? ' These figures do not show which ad paid back most. Find out which ads those customers came from before you stop, keep or raise one.' : ''}`
        : missing.inDoubt ? 'Some figures are in doubt and not counted, so an ad can have brought more than it shows.'
          : noAdBrought ? 'Every order names an ad, or is known to have come without one.' : 'Every order names an ad.',
    }
  })
}
