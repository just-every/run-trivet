import type { Period } from '../model.ts'
import { day } from './source.ts'
import { index, links, type Keep } from './links.ts'
import type { Source } from './source.ts'

type Pair = { account: string; campaign: string }
type Basis = { campaign: string | null; reason: string; outside?: true; /** The one campaign these rows name, although it has no row in this month. */ names?: string }

export interface ScopedRow {
  source: Source
  /** A deal named here or on another row of the same receipt. */
  deal: string
  paymentDeal?: string
  interactions: number[]
  cohort: 'selected' | 'unknown' | 'outside'
  foreign: boolean
  accounts: string[]
  pairs: Pair[]
  notes: Set<string>
}

/** On a row that carries an inquiry, a sale or money when neither it nor a linked row has a date. */
export const undatedNote = 'Missing interaction date'
export const lateInquiry = 'Interaction after the deal was won'
const pairKey = (pair: Pair) => JSON.stringify([pair.account, pair.campaign])
const ids = ['contact', 'deal', 'receipt'] as const

function uniquePairs(pairs: Pair[]): Pair[] {
  return [...new Map(pairs.map(pair => [pairKey(pair), pair])).values()]
}

function suppliedPairs(row: Source): Pair[] {
  const pairs: Pair[] = []
  if (row.account && row.campaign) pairs.push({ account: row.account, campaign: row.campaign })
  if (row.click && row.mappedAccount && row.mappedCampaign) {
    pairs.push({ account: row.mappedAccount, campaign: row.mappedCampaign })
  }
  return pairs
}

export function scope(rows: Source[], period: Pick<Period,'account'|'month'|'asOf'>): ScopedRow[] {
  return rows.map(scoping(rows,period))
}

/** Reads one row against all of them. Years of rows go through one at a time, because what is said of each fills memory. */
export function scoping(rows: Source[], period: Pick<Period,'account'|'month'|'asOf'>): (source: Source) => ScopedRow {
  const asOf = day(period.asOf)
  const inMonth = (value: string) => value.startsWith(period.month + '-') && day(value) <= asOf
  const own = (account: string) => account === period.account
  // Two campaigns already conflict. After that only the first of this account or of another one can change an answer.
  const pairMatters: Keep<Pair> = (bucket, pair) => bucket.size < 2 || ![...bucket].some(kept => own(kept.account) === own(pair.account))
  // All dates outside the month say the same thing, so the first one stands for them.
  let outside: string | undefined
  const clickAccounts = index(rows, row => row.click,
    row => suppliedPairs(row).map(pair => pair.account), (bucket, account) => ![...bucket].some(kept => own(kept) === own(account)))
  const accountsFor = (row: Source) => [...new Set(
    [row.account,row.mappedAccount,...clickAccounts(row.click)].filter(Boolean),
  )]
  const foreign = (row: Source) => {
    const accounts = accountsFor(row)
    return accounts.length > 0 && !accounts.includes(period.account)
  }
  const local = rows.filter(row => !foreign(row))
  const pairs = new Map<string, Pair>()
  const explicit = new Map(local.map(row => [row, suppliedPairs(row).map(pair => {
    const key = pairKey(pair)
    const existing = pairs.get(key)
    if (existing) return existing
    pairs.set(key, pair)
    return pair
  })]))
  const clicks = index(local, row => row.click, row => explicit.get(row) ?? [], pairMatters)
  const direct = (row: Source) => row.click ? clicks(row.click) : explicit.get(row) ?? []
  const linked = links(local, row => !Number.isFinite(day(row.interaction)) ? []
    : [inMonth(row.interaction) ? row.interaction : outside ??= row.interaction], inMonth, direct, pairMatters)

  return source => {
    const notes = new Set<string>()
    if (foreign(source)) return {
      source, deal: source.deal, interactions: [], cohort: 'outside', foreign: true, accounts: accountsFor(source), notes: new Set(['Evidence belongs to another account']), pairs: [],
    }
    const dates = linked.dates(source)
    const selected = dates.filter(inMonth)
    let cohort: ScopedRow['cohort'] = 'selected'
    if (!dates.length || dates.some(date => !Number.isFinite(day(date)))) {
      cohort = 'unknown'
      if (source.interaction) notes.add('Invalid interaction date')
      else if (ids.some(id => source[id]) || source.qualified || source.won || source.amount || source.booked) {
        notes.add(undatedNote)
      }
    } else if (!selected.length) {
      cohort = 'outside'
      notes.add('Interaction outside the selected month or as-of date')
    } else if (selected.length !== dates.length) {
      cohort = 'unknown'
      notes.add('Conflicting interaction cohorts')
    }
    if (linked.impossible(source)) notes.add(lateInquiry)
    const exact = direct(source)
    if (source.click && !exact.length) notes.add('Missing click mapping')
    const nearby = source.click && !exact.length ? [] : linked.pairs(source)
    return { source, deal: linked.deal(source), paymentDeal: linked.paymentDeal(source),
      interactions: selected.map(day), cohort, foreign: false, accounts: accountsFor(source), notes, pairs: [...new Set([...exact, ...nearby])] }
  }
}

/** Said of customers whose Campaign ID is "none": somebody asked, and no ad brought them. A blank one means that nobody knows. */
export const noAdBrought = 'No ad brought this customer'
/** Said when another row or the click speaks for an ad all the same. */
export const disputed = ['Conflicting candidate campaigns', 'Missing click mapping', lateInquiry]

export function attribution(rows: ScopedRow[], account: string, campaigns: ReadonlySet<string>): Basis {
  const pairs = uniquePairs(rows.flatMap(row => row.pairs))
  const accounts = new Set([...pairs.map(pair => pair.account), ...rows.map(row => row.source.account).filter(Boolean)])
  if (accounts.size && !accounts.has(account)) {
    return { campaign: null, reason: 'Evidence belongs to another account', outside: true }
  }
  if (pairs.length > 1 || accounts.size > 1) return { campaign: null, reason: 'Conflicting candidate campaigns' }
  const pair = pairs[0]
  if (!pair) return { campaign: null, reason: 'No linked row names the ad account and the campaign' }
  if (rows.some(({ source }) => (source.campaign && source.campaign !== pair.campaign) ||
    (source.click && source.mappedCampaign && source.mappedCampaign !== pair.campaign) ||
    (source.click && source.mappedAccount && source.mappedAccount !== pair.account))) {
    return { campaign: null, reason: 'Conflicting candidate campaigns' }
  }
  if (pair.campaign === 'none') return { campaign: null, reason: noAdBrought }
  if (!campaigns.has(pair.campaign)) {
    return { campaign: null, reason: 'Campaign ID absent from account history', names: pair.campaign }
  }
  if (!rows.some(row => row.cohort === 'selected' && row.pairs.some(candidate => pairKey(candidate) === pairKey(pair)))) {
    return { campaign: null, reason: 'Interaction cohort cannot be established' }
  }
  return { campaign: pair.campaign, reason: '' }
}
