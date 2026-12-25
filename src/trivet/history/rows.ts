import { accountId } from '../account.ts'
import { idText, type Period } from '../model.ts'
import { quote } from '../quote.ts'

const columns = {
  campaign: ['campaign id'], name: ['campaign', 'campaign name'],
  cost: ['cost'], clicks: ['clicks'], impressions: ['impressions', 'impr.'], conversions: ['conversions', 'conv.'],
  day: ['day', 'date'], month: ['month'], starts: ['reporting starts'], ends: ['reporting ends'], account: ['customer id', 'account id'],
  currency: ['currency code', 'currency'], zone: ['time zone', 'account time zone', 'timezone'],
  extracted: ['extraction date', 'extracted', 'extracted at'],
  group: ['ad group id'], groupName: ['ad group', 'ad group name'],
  action: ['conversion action'], actionId: ['conversion action id'],
} as const

export interface Metrics {
  cost: number | null
  clicks: number | null
  impressions: number | null
  conversions: number | null
}

export interface SourceRow extends Metrics {
  row: number
  cells: string[]
  campaign: string
  name: string
  account: string
  currency: string
  timeZone: string
  extracted: string
  month: string
  day: string | null
  group: string
  groupName: string
  action: string
  actionId: string
  total: string
}

/** Records a finding that leaves spend incomplete. Findings quote cells, so their wording never decides that. */
export type Gap = (finding: string) => void
/** The row belongs to another account or a later download, so leaving it out loses no spend here. */
class Elsewhere extends Error {}

export const metricNames = ['cost', 'clicks', 'impressions', 'conversions'] as const
type Metric = typeof metricNames[number]

export function calendar(month: string): string[] {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return []
  const end = new Date(`${month}-28T00:00:00Z`)
  end.setUTCDate(32)
  return Array.from({ length: 32 - end.getUTCDate() }, (_, i) =>
    `${month}-${String(i + 1).padStart(2, '0')}`)
}

function date(value: string): boolean {
  return calendar(value.slice(0, 7)).includes(value)
}

const months = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
]

export function googleDate(value: string): string {
  const named = /^([a-z]{3,9})(?: (\d{1,2}),)? (\d{4})$/i.exec(value)
  if (!named) return value
  const label = named[1].toLowerCase()
  const month = months.findIndex(name => name === label || name.slice(0, 3) === label) + 1
  if (!month) return value
  const prefix = `${named[3]}-${String(month).padStart(2, '0')}`
  return named[2] ? `${prefix}-${named[2].padStart(2, '0')}` : prefix
}

export function costNumber(value: bigint): number {
  const number = Number(value)
  if (!Number.isSafeInteger(number)) throw new RangeError('History cost is outside the safe range.')
  return number
}

/** Meta Ads Manager names the same figures in its own way and puts the currency in the heading of the spend. A column that already has our name wins. */
export function columnNames(headers: string[]): { names: string[]; currency: string } {
  const plain = headers.map(cell => cell.trim().toLowerCase())
  let currency = ''
  const names = plain.map(name => {
    const spent = /^amount spent(?: \(([a-z]{3})\))?$/.exec(name)
    const ours = spent ? 'cost' : name === 'link clicks' ? 'clicks' : name === 'results' ? 'conversions' : name
    if (ours === name || plain.includes(ours)) return name
    if (spent?.[1]) currency = spent[1].toUpperCase()
    return ours
  })
  return { names, currency }
}

/** Meta gives each row its first and last day. One day or one whole calendar month has a place here. The month still running can stop anywhere. */
export function span(starts: string, ends: string, running: string): string {
  if (!date(starts) || !date(ends) || starts > ends) return ''
  if (starts === ends) return starts
  const month = starts.slice(0, 7), days = calendar(month)
  return ends.startsWith(month) && (month >= running || starts === days[0] && ends === days.at(-1)) ? month : ''
}

/** A Google Ads download starts with a title and a date range. The headings are the first row that names them. */
export function headings(table: string[][], ...names: string[]): number {
  return Math.max(0, table.slice(0, 10).findIndex(cells => {
    const found = columnNames(cells).names
    return names.every(name => found.includes(name))
  }))
}

/** Google writes the label of a total row in its first cell, whichever column that is. A campaign can be named "Total ..." too. */
export const totalLabel = (...cells: string[]) => cells.map(cell => cell.trim())
  .find(value => /^(totals?(?:$|:)|filtered total|account total$)/i.test(value)) ?? ''

/** Meta can add one row for all campaigns. It has no campaign ID and no name, or a name that counts the rows. */
export const summaryRow = (id: string, name: string) => !id && (!name.trim() || /^results from \d/i.test(name.trim()))

/** 1.20210E+17, which some countries write with a comma. */
export const rounded = (id: string) => /^\d[.,]?\d*e\+?\d+$/i.test(id)

export function unknown(value: string): string {
  return /^(--|—|n\/a)$/i.test(value) ? '' : value
}

function metric(value: string, field: Metric): number | null {
  value = unknown(value)
  if (!value) return null
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) {
    throw new Error(`invalid ${field} ${quote(value)}`)
  }
  const decimal = value.replaceAll(',', '')
  const [whole, fraction = ''] = decimal.replace(/^-/, '').split('.')
  if (field === 'cost' && !/[1-9]/.test(fraction.slice(6))) {
    const micros = BigInt(whole) * 1_000_000n + BigInt(fraction.slice(0, 6).padEnd(6, '0'))
    return costNumber(decimal.startsWith('-') ? -micros : micros)
  }
  const amount = Number(decimal)
  if (field === 'conversions' && Number.isFinite(amount) ||
      (field === 'clicks' || field === 'impressions') && !decimal.startsWith('-') &&
      !/[1-9]/.test(fraction) && Number.isSafeInteger(amount)) {
    return amount
  }
  throw new Error(`out-of-range or inexact ${field} ${quote(value)}`)
}

export function readRows(input: Period, table: string[][], findings: string[], gap: Gap): SourceRow[] {
  const start = headings(table, 'campaign id')
  const headers = table[start], body = table.slice(start + 1)
  if (!headers?.length) {
    findings.push('History CSV is empty.')
    return []
  }
  const { names: normalized, currency: headingCurrency } = columnNames(headers)
  const indexes = new Map<keyof typeof columns, number>()
  let invalid = false
  for (const field of Object.keys(columns) as (keyof typeof columns)[]) {
    const matches = normalized.flatMap((cell, i) =>
      (columns[field] as readonly string[]).includes(cell) ? [i] : [])
    if (matches.length > 1) {
      findings.push(`Ambiguous history header for ${field}.`)
      invalid = true
    }
    if (matches.length) indexes.set(field, matches[0])
  }
  const missing = (['campaign', 'name', ...metricNames] as const).filter(field => !indexes.has(field))
  if (missing.length) {
    const labels = {campaign:'Campaign ID',name:'Campaign',clicks:'Clicks',cost:'Cost',impressions:'Impressions',conversions:'Conversions'}
    findings.push(`Missing columns — ${missing.map(field => labels[field]).join(', ')}.`)
  }
  if (invalid || missing.length) {
    findings.push(`${body.length} history data rows could not be read.`)
    return []
  }
  if (!body.length) findings.push('History CSV has headers and no data rows.')
  const rows: SourceRow[] = []
  for (const [i, cells] of body.entries()) {
    const row = i + start + 2
    const cell = (field: keyof typeof columns) => unknown(cells[indexes.get(field) ?? -1]?.trim() ?? '')
    const id = cell('campaign')
    const total = totalLabel(id) || (id ? '' : totalLabel(cell('name'), cells[0])) || (indexes.has('starts') && summaryRow(id, cell('name')) ? 'Summary row' : '')
    // The label can stand where a date, customer or currency belongs. It is not a wrong one.
    const get = (field: keyof typeof columns) => total && totalLabel(cell(field)) ? '' : cell(field)
    try {
      if (cells.length !== headers.length || cells.every(cell => !cell.trim())) {
        throw new Error('empty row or column count differs from the header')
      }
      const account = accountId(get('account') || input.account)
      const currency = (get('currency') || headingCurrency || input.currency).toUpperCase()
      const timeZone = get('zone') || input.timeZone
      if (account !== accountId(input.account)) throw new Elsewhere('customer differs from the selected account')
      if (currency !== input.currency.toUpperCase()) throw new Error(`currency ${idText(currency)} differs from ${input.currency}`)
      if (timeZone !== input.timeZone) throw new Error(`time zone ${idText(timeZone)} differs from ${idText(input.timeZone)}`)
      // A breakdown by month can write a month as its first and last day. The reporting dates say the same, so they decide.
      const written = googleDate(get('month')), inMonth = indexes.has('starts') && !calendar(written).length && !date(written) ? '' : written
      const named = googleDate(get('day')) || inMonth
      const reported = named || !indexes.has('starts') ? '' : span(get('starts'), get('ends'), input.extracted.slice(0, 7))
      if (total && !named && indexes.has('starts') && !reported) {
        findings.push(`Row ${row} totals the whole file, so it is not compared with ${input.month}.`)
        continue
      }
      if (!named && indexes.has('starts') && !reported) throw new Error('its dates are neither one day nor one whole month')
      const day = googleDate(get('day')) || (reported.length === 10 ? reported : null)
      const monthValue = inMonth || (reported.length === 7 ? reported : '')
      if (day && !date(day)) throw new Error(`invalid Day ${idText(day)}`)
      if (monthValue && !calendar(monthValue).length && !date(monthValue)) {
        throw new Error(`invalid Month ${idText(monthValue)}`)
      }
      if (!day && !monthValue && (indexes.has('day') || indexes.has('month'))) {
        if (total) {
          findings.push(`Row ${row} totals the whole file, so it is not compared with ${input.month}.`)
          continue
        }
        throw new Error('both Day and Month are missing')
      }
      const month = monthValue.slice(0, 7) || day?.slice(0, 7) || input.month
      if (day && !day.startsWith(month)) throw new Error('Day and Month disagree')
      if (month !== input.month) {
        findings.push(`Row ${row} belongs to a different reporting month (${month}).`)
        continue
      }
      const extracted = get('extracted') || input.extracted
      if (!date(extracted)) throw new Error('invalid extraction date')
      if (extracted > input.asOf) throw new Elsewhere('extraction is after the as-of date')
      const name = cell('name')
      if (!id && !total) throw new Error('Campaign ID is missing')
      if (rounded(id)) throw new Error('a spreadsheet has shortened its campaign ID')
      const group = get('group')
      const groupName = get('groupName')
      const cost = metric(get('cost'), 'cost')
      const clicks = metric(get('clicks'), 'clicks')
      const impressions = metric(get('impressions'), 'impressions')
      const conversions = metric(get('conversions'), 'conversions')
      if ([cost, clicks, impressions, conversions].every(value => value === null)) {
        throw new Error('all performance metrics are missing')
      }
      if (!name && !total) findings.push(`Row ${row} is missing a campaign name for ${idText(id)}.`)
      if (!group && groupName) findings.push(`Row ${row} identifies ad group ${quote(groupName)} by name within the campaign.`)
      rows.push({
        row, cells, campaign: total ? '' : id, name, account, currency, timeZone, extracted, month, day,
        group, groupName, action: get('action'), actionId: get('actionId'), total,
        cost, clicks, impressions, conversions,
      })
    } catch (error) {
      const finding = `Row ${row} was excluded (${(error as Error).message}).`
      if (error instanceof Elsewhere) findings.push(finding)
      else gap(finding)
    }
  }
  return rows
}
