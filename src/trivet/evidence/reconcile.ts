import type { Evidence, History, Match, Outcomes, Period } from '../model.ts'
import { attribution, scope } from './scope.ts'
import type { ScopedRow } from './scope.ts'
import { day, micros, readSource } from './source.ts'
import type { Source } from './source.ts'

const currencyCode = /^[A-Z]{3}$/
const empty = (): Outcomes => ({ qualified: 0, won: 0, booked: 0, net: 0 })
type Field = keyof Outcomes

function groups(rows: ScopedRow[], field: 'contact' | 'deal' | 'receipt', ...data: (keyof Source)[]): ScopedRow[][] {
  const indexed = new Map<string, ScopedRow[]>()
  for (const row of rows) {
    const id = row.source[field]
    if (!id) {
      if (data.some(key => row.source[key])) row.notes.add('Withheld or missing ' + field + ' ID')
      continue
    }
    const bucket = indexed.get(id) ?? []
    bucket.push(row)
    indexed.set(id, bucket)
  }
  return [...indexed.values()]
}

function dates(rows: ScopedRow[], field: 'qualified' | 'won' | 'paid', label: string) {
  const dated = rows.flatMap(row => {
    const value = row.source[field]
    if (!value) return []
    const date = day(value)
    if (Number.isFinite(date)) return [{ row, date }]
    row.notes.add('Invalid ' + label + ' date')
    return []
  })
  if (!dated.length && rows.every(row => !row.source[field])) rows[0].notes.add('Missing ' + label + ' date')
  return dated
}

function stage(rows: ScopedRow[], field: 'qualified' | 'won', period: Period) {
  const label = field === 'qualified' ? 'historical qualification' : 'historical won'
  const dated = dates(rows, field, label)
  const window = field === 'qualified' ? period.windowDays : Infinity
  const asOf = day(period.asOf)
  const eligible = dated.flatMap(({ row, date }) => {
    const qualifying = row.interactions.filter(interaction => date >= interaction && date - interaction <= window)
    if (date <= asOf && (!row.interactions.length || qualifying.length)) {
      return [{ row, ambiguous: qualifying.length !== row.interactions.length }]
    }
    row.notes.add(label + ' date outside the eligible interval')
    return []
  })
  const owner = eligible.find(({ row, ambiguous }) => row.cohort === 'selected' && !ambiguous) ?? eligible[0]
  if (!owner) return
  for (const { row } of eligible) if (row !== owner.row) row.notes.add('Repeated ' + field + ' outcome')
  let reason = owner.ambiguous ? 'Interaction dates disagree on the ' + field + ' interval' : ''
  if (new Set(dated.map(entry => entry.date)).size > 1) reason = 'Conflicting ' + label + ' dates'
  return { row: owner.row, reason }
}

function money(rows: ScopedRow[], field: 'amount' | 'booked') {
  const values = rows.flatMap(row => {
    if (!row.source[field]) return []
    const amount = micros(row.source[field])
    const currency = row.source.currency.toUpperCase()
    if (amount === null) row.notes.add('Invalid or unsafe ' + field)
    if (!currencyCode.test(currency)) row.notes.add('Missing or invalid native currency')
    return amount === null || !currencyCode.test(currency) ? [] : [{ row, amount, currency }]
  })
  const first = values.find(({ row }) => row.cohort === 'selected') ?? values[0]
  if (!first) return
  if (values.some(value => value.amount !== first.amount || value.currency !== first.currency)) {
    for (const value of values) value.row.notes.add('Conflicting ' + field + ' or currency for the same ID')
    return
  }
  for (const value of values) if (value !== first) value.row.notes.add('Repeated ' + field + ' for the same ID')
  return first
}

function safeTotal(value: bigint): number {
  const amount = Number(value)
  if (!Number.isSafeInteger(amount)) throw new RangeError('Evidence total exceeds safe integer micros')
  return amount
}

export function reconcileRows(period: Period, history: History, grid: string[][]): Evidence {
  const { rows, finding } = readSource(grid)
  const result: Evidence = { matches: [], attributed: [], unresolved: [], findings: finding ? [finding] : [] }
  const currency = period.currency.toUpperCase()
  const asOf = day(period.asOf)
  if (!period.account || !Number.isFinite(day(period.month + '-01')) || !Number.isFinite(asOf) ||
    !Number.isSafeInteger(period.windowDays) || period.windowDays < 0 || !currencyCode.test(currency)) {
    result.findings.push('Invalid evidence account, month, as-of date, qualification window or report currency')
    return result
  }

  const campaigns = new Set(history.campaigns.map(item => item.campaign))
  const scoped = scope(rows, period)
  const eligible = scoped.filter(row => row.cohort !== 'outside')
  type Credit = Outcomes & { campaign: string | null; currency: string }
  const credits = new Map<ScopedRow, Credit[]>()
  const attributed = new Map<string, Match[]>()
  const unresolved = new Map<string, Match[]>()

  function credit(rows: ScopedRow[], owner: ScopedRow, field: Field, value: number, native = currency, issue = '') {
    const basis = attribution(rows, period.account, campaigns)
    if (basis.outside) {
      for (const row of rows) row.notes.add(basis.reason)
      return
    }
    if (issue) for (const row of rows) row.notes.add(issue)
    if (basis.reason) for (const row of rows) row.notes.add(basis.reason)
    const unknown = owner.cohort === 'unknown'
    if (unknown) owner.notes.add('Outcome has an unconfirmed interaction cohort')
    if (native !== currency) owner.notes.add('Native currency differs from report currency')
    const campaign = issue || unknown || native !== currency ? null : basis.campaign
    const matches = credits.get(owner) ?? []
    const match = matches.find(item => item.campaign === campaign && item.currency === native) ??
      { campaign, currency: native, ...empty() }
    match[field] = value
    if (!matches.includes(match)) matches.push(match)
    credits.set(owner, matches)
  }

  for (const rows of groups(eligible, 'contact', 'qualified')) {
    const qualified = stage(rows, 'qualified', period)
    if (qualified) credit(rows, qualified.row, 'qualified', 1, currency, qualified.reason)
  }
  for (const rows of groups(eligible, 'deal', 'won', 'booked')) {
    const won = stage(rows, 'won', period)
    const booked = money(rows, 'booked')
    if (won) credit(rows, won.row, 'won', 1, currency, won.reason)
    if (won && booked) credit(rows, booked.row, 'booked', booked.amount, booked.currency, won.reason)
    if (!won && booked) booked.row.notes.add('Booked value requires an eligible won date')
  }
  for (const rows of groups(eligible, 'receipt', 'amount', 'paid')) {
    const cash = money(rows, 'amount')
    const dated = dates(rows, 'paid', 'payment')
    if (!cash) {
      if (dated.length && rows.every(row => !row.source.amount)) dated[0].row.notes.add('Missing receipt amount')
      continue
    }
    const paymentDays = new Set(dated.map(entry => entry.date))
    if (paymentDays.size > 1) for (const row of rows) row.notes.add('Conflicting payment dates for the same ID')
    if (!dated.length) continue
    if (dated.some(entry => entry.date > asOf)) {
      cash.row.notes.add('Payment date after the as-of date')
      continue
    }
    const before = dated.some(({ row, date }) =>
      row.interactions.some(interaction => date < interaction))
    const issue = before ? 'Payment before a possible interaction' : paymentDays.size > 1 ? 'Conflicting payment dates' : ''
    credit(rows, cash.row, 'net', cash.amount, cash.currency, issue)
  }

  for (const row of scoped) {
    const { source, notes } = row
    const entries = credits.get(row)
    if (!entries && row.cohort !== 'outside' && (source.contact || source.deal || source.receipt || source.click)) {
      const { reason } = attribution([row], period.account, campaigns)
      if (reason) notes.add(reason)
    }
    const reason = [...notes].join('. ') || null
    if (reason) result.findings.push('Evidence CSV record ' + source.row + ' — ' + reason)
    for (const item of entries ?? [{ campaign: null, currency: source.currency.toUpperCase(), ...empty() }]) {
      const match: Match = {
        contact: source.contact, deal: source.deal, receipt: source.receipt, click: source.click,
        row: source.row, reason, campaign: item.campaign, qualified: !!item.qualified, won: !!item.won,
        booked: item.booked, net: item.net, currency: item.currency,
      }
      result.matches.push(match)
      if (!entries) continue
      const key = item.campaign ?? item.currency
      const bucket = item.campaign === null ? unresolved : attributed
      const matches = bucket.get(key) ?? []
      matches.push(match)
      bucket.set(key, matches)
    }
  }

  function totals(matches: Match[]): Outcomes {
    let booked = 0n
    let net = 0n
    let qualified = 0
    let won = 0
    for (const match of matches) {
      qualified += Number(match.qualified)
      won += Number(match.won)
      booked += BigInt(match.booked)
      net += BigInt(match.net)
    }
    return { qualified, won, booked: safeTotal(booked), net: safeTotal(net) }
  }
  result.attributed = [...attributed].map(([campaign, matches]) => ({ campaign, totals: totals(matches) }))
  result.unresolved = [...unresolved].map(([currency, matches]) => ({ currency, totals: totals(matches) }))
  return result
}
