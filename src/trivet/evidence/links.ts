import { day, type Source } from './source.ts'

/** Every row reads its whole bucket. Keep only values that can still change the answer. */
export type Keep<T> = (bucket: Set<T>, value: T) => boolean
export function index<T>(rows: Source[], keyOf: (row: Source) => string, values: (row: Source) => T[], keep: Keep<T>) {
  const result = new Map<string, Set<T>>()
  for (const row of rows) {
    const key = keyOf(row)
    if (!key) continue
    const entries = values(row)
    if (!entries.length) continue
    const bucket = result.get(key) ?? new Set<T>()
    for (const value of entries) if (keep(bucket, value)) bucket.add(value)
    result.set(key, bucket)
  }
  return (key: string) => [...(result.get(key) ?? [])]
}

const two: Keep<string> = bucket => bucket.size < 2
const contact = (row: Source) => row.contact
const distinct = <T>(items: T[]) => [...new Set(items)]

/**
 * Read the deal and receipt together before asking which inquiry a contact can identify.
 * A row that only says "customer A paid receipt P" already has P's deal and inquiry day,
 * even when those stand on other rows. A shared receipt must not join two different jobs.
 */
export function links<T>(rows: Source[], date: (row: Source) => string[], inMonth: (day: string) => boolean,
  direct: (row: Source) => T[], keep: Keep<T>) {
  const orders = index(rows, row => row.receipt, row => row.deal ? [row.deal] : [], two)
  const deal = (row: Source) => {
    if (row.deal || !row.receipt) return row.deal
    const ids = orders(row.receipt)
    return ids.length === 1 ? ids[0] : ''
  }
  const key = (row: Source) => {
    const id = deal(row)
    return id ? 'deal:' + id : row.receipt ? 'receipt:' + row.receipt : ''
  }
  const won = new Map<string, string>()
  for (const row of rows) {
    const id = deal(row)
    if (id && Number.isFinite(day(row.won)) && row.won <= (won.get(id) ?? row.won)) won.set(id, row.won)
  }
  // A late settlement cannot turn an inquiry made after the sale into its source.
  const impossible = new Set(rows.filter(row => row.interaction && row.interaction > (won.get(deal(row)) ?? row.interaction)).map(deal))
  const stated = index(rows, key, date, () => true)
  const known = (row: Source) => row.interaction ? date(row) : stated(key(row))
  const visits = index(rows, contact, known, () => true)
  const jobs = index(rows, contact, row => deal(row) ? [deal(row)] : [], two)
  const possible = (row: Source) => {
    const dates = known(row)
    if (dates.length || !row.contact || jobs(row.contact).length > 1) return dates
    const sale = won.get(deal(row))
    return visits(row.contact).filter(date => !sale || !inMonth(date) || date <= sale)
  }
  const inferred = index(rows, key, possible, () => true)
  const dates = (row: Source) => row.interaction ? [row.interaction] : key(row) ? inferred(key(row)) : possible(row)

  // Only a dated or uniquely dated inquiry can supply evidence to another row.
  const inquiry = (row: Source) => {
    if (!row.contact) return ''
    const days = dates(row)
    return days.length === 1 && inMonth(days[0]) ? JSON.stringify([row.contact, days[0]]) : ''
  }
  const local = rows.filter(row => !row.interaction || inMonth(row.interaction))
  const named = index(local, key, direct, keep)
  const facts = (row: Source) => key(row) ? named(key(row)) : direct(row)
  const ads = index(local, inquiry, facts, keep)
  const atVisit = index(local, inquiry, row => deal(row) ? [deal(row)] : [], two)
  const missing = new Set(local.filter(row => deal(row) && !facts(row).length).map(inquiry))

  // Two jobs on a day do not lend their ads to each other. A payment naming
  // only the customer and day can still name the ad if every job agrees.
  function nearby(row: Source) {
    if (!row.contact) return []
    // If two rows disagree on this order's day, a contact-only link must
    // work on both dates. A later visit alone cannot explain the earlier sale.
    const days = (key(row) ? inferred(key(row)) : dates(row)).filter(inMonth)
    const result = []
    for (const day of days) {
      const visit = JSON.stringify([row.contact, day])
      if (atVisit(visit).length > 1 && (deal(row) || facts(row).length || missing.has(visit))) return []
      const found = ads(visit)
      if (days.length > 1 && !found.length) return []
      result.push(...found)
    }
    return distinct(result)
  }
  const linked = index(local, key, row => [...direct(row), ...nearby(row)], keep)
  const receivedFor = index(local, row => row.receipt, row => atVisit(inquiry(row)), two)
  return {
    deal, dates, impossible: (row: Source) => impossible.has(deal(row)),
    pairs: (row: Source) => key(row) ? linked(key(row)) : nearby(row),
    /** Only one job at the inquiry can identify an otherwise unlabelled settlement. */
    paymentDeal(row: Source) {
      if (deal(row)) return deal(row)
      const ids = row.receipt ? receivedFor(row.receipt) : atVisit(inquiry(row))
      return ids.length === 1 ? ids[0] : undefined
    },
  }
}
