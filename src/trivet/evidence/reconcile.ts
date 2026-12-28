import type { Evidence, History, Match, Outcomes, Period, Report, Submission, ValueException } from '../model.ts'
import { parseCsv } from '../csv.ts'
import { attribution, disputed, lateInquiry, noAdBrought, scope } from './scope.ts'
import type { ScopedRow } from './scope.ts'
import { day, hasPayments, micros, readSource, stagesOf } from './source.ts'
import type { Source } from './source.ts'
import { accountId } from '../account.ts'
import { mostStored, tooLarge } from '../source-error.ts'
import { currencyCode, money, withhold } from './values.ts'

const notQualified = 'Missing historical qualification date', notWon = 'Missing historical won date'
/** On an inquiry of somebody who became a qualified lead through one in another month. One person is one lead. */
export const countedElsewhere = 'This customer also wrote in another month and counts there as a qualified lead'
const otherCurrency = 'Native currency differs from report currency'
const settled = new Set([notQualified,notWon,countedElsewhere,noAdBrought])
/** Known to have come without an ad, and nothing else speaks for one. */
export const withoutAd = ({ campaign, reason }: Pick<Match, 'campaign' | 'reason'>) => {
  const notes = campaign === null && reason ? reason.split('. ') : []
  return notes.includes(noAdBrought) && !notes.some(note => disputed.includes(note))
}
/** All that is said of a row that leaves nothing to repair: its campaign is known, or known to be none, and it has perhaps not met the rule or brought an order so far, also when the sheet gives it a job number. */
export const nothingOpen = (reason: string|null) => {
  const known = withoutAd({ campaign: null, reason })
  return reason !== null && reason.split('. ').every(note => settled.has(note) || known && (note === otherCurrency || note.startsWith('Repeated ')))
}
const empty = (): Outcomes => ({ qualified: 0, won: 0, booked: 0, net: 0 })
type Field = keyof Outcomes

/** A sheet can write 0 for a customer who bought nothing. That is no order and no payment that lacks its number. */
const says = ({ source }: ScopedRow, key: keyof Source) => (key === 'booked' || key === 'amount') && micros(source[key]) === 0 ? false : !!source[key]

function groups(rows: ScopedRow[], field: 'contact' | 'deal' | 'receipt', ...data: (keyof Source)[]): ScopedRow[][] {
  const indexed = new Map<string, ScopedRow[]>()
  for (const row of rows) {
    const id = field === 'deal' ? row.deal : row.source[field]
    if (!id) {
      if (data.some(key => says(row, key))) row.notes.add('Withheld or missing ' + field + ' ID')
      continue
    }
    const bucket = indexed.get(id) ?? []
    bucket.push(row)
    indexed.set(id, bucket)
  }
  return [...indexed.values()]
}

const paymentDetails = ({ source }: ScopedRow) => source.amount || source.paid
const missingAmount = 'Missing receipt amount'

function pendingReceipt(rows: ScopedRow[]): ValueException {
  return { kind: 'net', rows: rows.map(row => row.source.row), amounts: [], reason: 'Receipt ID has no payment date or amount' }
}

/** Check the whole receipt, even when an account or month dispute came first.
 * Its link, payment date and native amount can be on different rows. Keep the
 * signed candidates for the limits without giving the ad credit for them. */
function scopePartials(exceptions: ValueException[], scoped: ScopedRow[], account: string, campaigns: ReadonlySet<string>) {
  let changed = false
  for (const item of exceptions) {
    if (item.kind !== 'net' || item.pendingCampaign === null) continue
    const rows = item.rows.map(n => scoped[n - 2])
    if (!rows.length || rows.some(row => !row?.source.receipt)) continue
    const dated = rows.filter(({ source }) => source.paid), amounts = rows.filter(({ source }) => source.amount)
    if (dated.length && dated.every(({ source }) => Number.isFinite(day(source.paid))) &&
      amounts.length && amounts.every(({ source }) => micros(source.amount) !== null && currencyCode.test(source.currency))) continue
    const { campaign, reason, names } = attribution(rows, account, campaigns)
    // As in credit(), an inquiry after the sale cannot identify the ad that brought it.
    const pending = rows.some(row => row.notes.has(lateInquiry)) ? null : reason === noAdBrought ? 'none' : campaign ?? names ?? null
    if (pending === item.pendingCampaign) continue
    item.pendingCampaign = pending
    changed = true
  }
  return changed
}

/** Earlier comparisons skipped bare IDs and withheld partial receipts without their campaign.
 * Recover only that information from this revision's own file, keeping the saved amounts and credits. */
export function recoverReceipts({ period, history, evidence }: Report, input: () => Submission) {
  if (evidence.noPayments) return false
  const withheld = new Map(evidence.exceptions?.flatMap(item => item.kind === 'net' ? item.rows.map(row => [row, item] as const) : []))
  const counted = new Set(evidence.matches.filter(match => match.net || match.measuredZero).map(match => match.receipt))
  if (!evidence.matches.some(match => match.receipt && !counted.has(match.receipt) &&
    (withheld.get(match.row)?.pendingCampaign === undefined || match.reason?.includes(lateInquiry)))) return false
  const { rows } = readSource(parseCsv(input().evidenceCsv))
  const account = accountId(period.account)
  const campaigns = new Set(history.campaigns.map(item => item.campaign))
  const scoped = scope(rows, { ...period, account })
  const receipts = groups(scoped, 'receipt').filter(group => group.some(row => row.cohort !== 'outside'))
  const pending: ValueException[] = []
  // A separate dated zero can stand beside a missing receipt, even in a different month.
  // Older matches did not mark it. Use the same owner as the original credit.
  const zeros = new Map<number, string>(), cutoff = day(period.asOf)
  for (const group of receipts) {
    if (counted.has(group[0].source.receipt) || group.some(({ source }) => withheld.has(source.row))) continue
    if (!group.some(paymentDetails)) pending.push(pendingReceipt(group))
    else if (!group.some(({ source }) => source.amount || Number.isFinite(day(source.paid)))) withhold(pending, group, 'amount', missingAmount)
    if (!group.some(({ source }) => day(source.paid) <= cutoff)) continue
    const payment = money(group, 'amount', [])
    if (payment?.amount === 0) zeros.set(payment.row.source.row, payment.currency)
  }
  for (const match of evidence.matches) if (zeros.get(match.row) === match.currency) match.measuredZero = true
  const exceptions = [...evidence.exceptions ?? [], ...pending]
  const recovered = scopePartials(exceptions, scoped, account, campaigns)
  if (!recovered && !pending.length) return false
  evidence.exceptions = exceptions
  return true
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

/** Of a customer who wrote in several months, the day of the first inquiry that met the rule in time. Every month finds the same one,
 * so the customer counts once. Nothing if a date is unreadable, because then nobody knows which came first. */
function firstQualifying(rows: ScopedRow[], { windowDays, asOf }: Period) {
  const read = (field: 'interaction' | 'qualified') => rows.flatMap(row => row.source[field] ? [day(row.source[field])] : []).sort((a, b) => a - b)
  const inquiries = read('interaction'), [qualified] = read('qualified')
  if (qualified === undefined || qualified > day(asOf) || ![...inquiries, ...read('qualified')].every(Number.isFinite)) return
  return inquiries.find(inquiry => qualified >= inquiry && qualified - inquiry <= windowDays)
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
  return { row: owner.row, eligible: eligible.map(entry => entry.row), reason }
}

function safeTotal(value: bigint): number {
  const amount = Number(value)
  if (!Number.isSafeInteger(amount)) throw new RangeError('Evidence total exceeds safe integer micros')
  return amount
}

export function reconcileRows(period: Period, history: History, grid: string[][]): Evidence {
  const { rows, finding } = readSource(grid)
  const exceptions: NonNullable<Evidence['exceptions']> = []
  const withheldQualified: NonNullable<Evidence['withheldQualified']> = []
  const result: Evidence = { stages: stagesOf(grid[0] ?? []), exceptions, withheldQualified, matches: [], attributed: [], unresolved: [], findings: finding ? [finding] : [],
    ...(rows.length && !hasPayments(grid[0]) ? { noPayments: true as const } : {}) }
  const currency = period.currency.toUpperCase()
  const asOf = day(period.asOf)
  if (!period.account || !Number.isFinite(day(period.month + '-01')) || !Number.isFinite(asOf) ||
    !Number.isSafeInteger(period.windowDays) || period.windowDays < 0 || !currencyCode.test(currency)) {
    result.findings.push('Invalid evidence account, month, as-of date, qualification window or report currency')
    return result
  }

  const campaigns = new Set(history.campaigns.map(item => item.campaign))
  const normalized = { ...period, account: accountId(period.account) }
  const scoped = scope(rows, normalized)
  const sameAccount = scoped.filter(row => !row.foreign)
  // The comparison names each of these rows in at least 140 bytes. Stop here when these alone are more than can be stored.
  if (sameAccount.length*140 > mostStored) throw tooLarge()
  const groupsInPeriod = (key: 'contact' | 'deal' | 'receipt', ...data: (keyof Source)[]) =>
    groups(scoped, key, ...data).filter(group => group.some(row => row.cohort !== 'outside') &&
      (!group.some(row => row.foreign) || hasAccount(group)))
  const accountConflict = (rows: ScopedRow[]) => rows.some(row =>
    row.accounts.some(account => account !== normalized.account) ||
    row.pairs.some(pair => pair.account !== normalized.account))
  const hasAccount = (rows: ScopedRow[]) => rows.some(row =>
    row.accounts.includes(normalized.account) || row.pairs.some(pair => pair.account === normalized.account))
  const scopeIssue = (rows: ScopedRow[]) => accountConflict(rows) ? 'associated with competing advertising accounts'
    : conflict(rows) ? 'associated with competing interaction months' : ''
  const conflict = (rows: ScopedRow[]) => rows.some(row =>
    row.cohort === 'outside' || row.notes.has('Conflicting interaction cohorts'))
  for (const row of sameAccount) {
    if (row.cohort === 'outside') continue
    const paid = day(row.source.paid)
    if (!row.source.receipt && (says(row, 'amount') || row.source.paid) && !(paid > asOf))
      withhold(exceptions,[row],'amount','Withheld or missing receipt ID')
    if (!row.deal && says(row, 'booked'))
      withhold(exceptions,[row],'booked','Withheld or missing deal ID')
  }
  type Credit = Outcomes & { campaign: string | null; currency: string; names?: string; measuredZero?: true }
  const credits = new Map<ScopedRow, Credit[]>()
  const attributed = new Map<string, Match[]>()
  const unresolved = new Map<string, Match[]>()

  function credit(rows: ScopedRow[], owner: ScopedRow, field: Field, value: number, native = currency, issue = '') {
    const basis = attribution(rows, normalized.account, campaigns)
    if (basis.outside) {
      for (const row of rows) row.notes.add(basis.reason)
      return
    }
    if (field !== 'qualified' && rows.some(row => row.notes.has(lateInquiry))) issue ||= lateInquiry
    if (issue) for (const row of rows) row.notes.add(issue)
    if (basis.reason) for (const row of rows) row.notes.add(basis.reason)
    const unknown = owner.cohort === 'unknown'
    if (unknown) owner.notes.add('Outcome has an unconfirmed interaction cohort')
    if (native !== currency) owner.notes.add(otherCurrency)
    const campaign = issue || unknown || native !== currency ? null : basis.campaign
    const names = campaign || issue || unknown ? undefined : basis.names ?? basis.campaign ?? undefined
    const matches = credits.get(owner) ?? []
    const match = matches.find(item => item.campaign === campaign && item.currency === native && item.names === names) ??
      { campaign, currency: native, ...(names ? { names } : {}), ...empty() }
    match[field] = value
    if (field === 'net' && value === 0) match.measuredZero = true
    if (!matches.includes(match)) matches.push(match)
    credits.set(owner, matches)
  }

  for (const rows of groupsInPeriod('contact', 'qualified')) {
    const inquiry = accountConflict(rows) || !conflict(rows) ? undefined : firstQualifying(rows, period)
    if (inquiry) {
      const here = rows.filter(row => row.cohort === 'selected'), first = here.find(row => day(row.source.interaction) === inquiry)
      if (first) credit(here.filter(row => row.interactions.includes(inquiry)), first, 'qualified', 1)
      else for (const row of here) row.notes.add(countedElsewhere)
      continue
    }
    const issue = scopeIssue(rows)
    const qualified = stage(rows, 'qualified', period)
    if (issue && qualified) {
      const reason = 'Qualified contact is ' + issue
      for (const row of rows) row.notes.add(reason)
      withheldQualified.push({rows:rows.map(row => row.source.row), reason})
      continue
    }
    // A contact can come back after qualifying. Only eligible inquiries can explain that qualification.
    if (qualified) credit(qualified.eligible, qualified.row, 'qualified', 1, currency, qualified.reason)
  }
  for (const rows of groupsInPeriod('deal', 'won', 'booked')) {
    const issue = scopeIssue(rows)
    const won = stage(rows, 'won', period)
    if (issue) {
      if (won || rows.some(row => row.source.booked)) withhold(exceptions,rows,'booked','Deal is ' + issue)
      continue
    }
    const booked = money(rows, 'booked', exceptions)
    if (won) credit(rows, won.row, 'won', 1, currency, won.reason)
    if (won && booked) credit(rows, booked.row, 'booked', booked.amount, booked.currency, won.reason)
    if (won && rows.every(row => !row.source.booked)) withhold(exceptions,rows,'booked','Missing booked amount for a won deal')
    if (!won && booked?.amount && !rows.some(row => day(row.source.won) > asOf))
      withhold(exceptions, rows, 'booked', 'Booked value requires an eligible won date')
  }
  for (const rows of groupsInPeriod('receipt', 'amount', 'paid')) {
    if (!rows.some(paymentDetails)) {
      if (!result.noPayments) exceptions.push(pendingReceipt(rows))
      continue
    }
    const dated = dates(rows, 'paid', 'payment')
    if (dated.length && dated.every(entry => entry.date > asOf)) {
      for (const { row } of dated) row.notes.add('Payment date after the as-of date')
      continue
    }
    const issue = scopeIssue(rows)
    if (issue) {
      withhold(exceptions,rows,'amount','Receipt is ' + issue)
      continue
    }
    if (!hasAccount(rows)) {
      withhold(exceptions,rows,'amount','Receipt has no confirmed advertising account. Give its row your Account ID to count the money. Campaign ID can stay blank')
      continue
    }
    if (!rows.some(row => row.cohort === 'selected') || rows.some(row =>
      row.source.interaction && !Number.isFinite(day(row.source.interaction)))) {
      withhold(exceptions,rows,'amount','Receipt has no confirmed interaction month')
      continue
    }
    const cash = money(rows, 'amount', exceptions)
    if (!cash) {
      if (rows.every(row => !row.source.amount)) withhold(exceptions,rows,'amount',missingAmount)
      continue
    }
    if (!dated.length || rows.some(row => row.source.paid && !Number.isFinite(day(row.source.paid)))) {
      withhold(exceptions,rows,'amount','Missing or invalid payment date')
      continue
    }
    const paymentDays = new Set(dated.map(entry => entry.date))
    if (paymentDays.size > 1) {
      withhold(exceptions,rows,'amount','Conflicting payment dates for the same ID')
      continue
    }
    const [paidOn] = paymentDays
    const before = rows.some(row => row.interactions.some(interaction => paidOn < interaction))
    if (before) {
      withhold(exceptions,rows,'amount','Payment before a possible interaction')
      continue
    }
    credit(rows, cash.row, 'net', cash.amount, cash.currency)
  }
  scopePartials(exceptions, scoped, normalized.account, campaigns)

  // Campaigns that inquiries name and that got nothing from them. That is a count of zero, if the file says at all who qualified.
  // A row in doubt that names the campaign could still be its first result, so then it stays unknown.
  const named = new Set<string>(), inDoubt = new Set<string>(period.sheet?.undated)
  const hasQualificationEntry = !!period.sheet?.qualified || rows.some(row => row.qualified)
  for (const row of scoped) {
    const { source, notes } = row
    if (row.foreign) {
      result.findings.push('Evidence CSV record ' + source.row + ' — Evidence belongs to another account')
      continue
    }
    const entries = credits.get(row)
    if (!entries && row.cohort !== 'outside' && (source.contact || source.deal || source.receipt || source.click)) {
      const { campaign, reason } = attribution([row], normalized.account, campaigns)
      if (reason) notes.add(reason)
      else if (campaign && hasQualificationEntry && source.contact && row.cohort === 'selected') named.add(campaign)
    }
    if (row.cohort !== 'outside' && [...notes].some(note => !nothingOpen(note))) for (const pair of row.pairs) inDoubt.add(pair.campaign)
    const reason = [...notes].join('. ') || null
    if (reason) result.findings.push('Evidence CSV record ' + source.row + ' — ' + reason)
    for (const item of entries ?? [{ campaign: null, currency: source.currency.toUpperCase(), ...empty() } as Credit]) {
      const match: Match = {
        contact: source.contact, deal: source.deal, receipt: source.receipt, click: source.click,
        ...(!source.deal && row.paymentDeal && (source.receipt || source.booked || source.amount) ? { linkedDeal: row.paymentDeal } : {}),
        row: source.row, reason, campaign: item.campaign, qualified: !!item.qualified, won: !!item.won,
        booked: item.booked, net: item.net, ...(item.measuredZero ? { measuredZero: true } : {}), currency: item.currency, ...(item.names ? { names: item.names } : {}),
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
  for (const campaign of named) if (!attributed.has(campaign) && !inDoubt.has(campaign)) result.attributed.push({ campaign, totals: empty() })
  result.unresolved = [...unresolved].map(([currency, matches]) => ({ currency, totals: totals(matches) }))
  return result
}
