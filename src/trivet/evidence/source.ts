import { accountId } from '../account.ts'
import { csvHeader } from '../csv.ts'
import type { Comparison, Evidence, Report, Submission } from '../model.ts'
export { writeRows } from '../csv.ts'

// Canonical CSV headers (case-sensitive, in any order). Cells may be blank.
// Contact ID,Deal ID,Receipt ID,Click ID,Campaign ID,Account ID,Interaction date,Qualified date,Won date,Payment date,Booked,Amount,Currency
// Use one row per association. A payment or signed refund has its own Receipt ID.
// Dates are YYYY-MM-DD. Money is decimal native currency with up to six places.
// Listed aliases are used in order when a canonical cell is blank. HubSpot
// exports with multiple IDs per cell must be expanded to one ID per association.
// Label and stage columns are ignored. Use exact provider IDs. A mapping row
// uses Click ID with Account ID and Campaign ID, or with both Mapped ID columns.
const columns = {
  contact: ['Contact ID', 'Contact Record ID', 'Associated Contact ID'],
  deal: ['Deal ID', 'Deal Record ID', 'Associated Deal ID'],
  receipt: ['Receipt ID', 'Refund ID'],
  click: ['Click ID', 'Google Click ID', 'GCLID'],
  campaign: ['Campaign ID'],
  account: ['Account ID'],
  mappedCampaign: ['Mapped Campaign ID'],
  mappedAccount: ['Mapped Account ID'],
  interaction: ['Interaction date'],
  qualified: ['Qualified date', 'Date entered "Qualified"'],
  won: ['Won date', 'Date entered "Closed Won"'],
  paid: ['Payment date'],
  booked: ['Booked', 'Deal Amount'],
  amount: ['Amount'],
  currency: ['Currency', 'Currency Code'],
} as const

type Field = keyof typeof columns
export type Source = Record<Field, string> & { row: number }
export type ErasureTarget =
  | { kind: 'contact' | 'deal' | 'receipt' | 'click'; id: string }
  | { kind: 'row'; row: number }

const fields = Object.keys(columns) as Field[]
const headers = new Set<string>(Object.values(columns).flat())
/** A column Trivet reads. The others are ignored and stay in the owner's file. */
export const knownColumn = (name: string) => headers.has(name.trim())

export function readSource(grid: string[][]): { rows: Source[]; finding?: string } {
  if (!grid.length) return { rows: [] }
  const { finding, read } = sourceReader(grid[0])
  if (finding) return { rows: [], finding }
  const rows: Source[] = []
  for (const [index,cells] of grid.slice(1).entries()) {
    const row = read(cells, index + 2)
    if (typeof row === 'string') return { rows: [], finding: row }
    rows.push(row)
  }
  return { rows }
}

/** Reads the rows under these headings one at a time. A text instead of a row says what is wrong with it. */
export function sourceReader(head: string[]): { finding?: string; read(cells: string[], record: number): Source | string } {
  const names = head.map(cell => cell.trim())
  const recognized = names.filter(name => headers.has(name))
  const refused = (finding: string) => ({ finding, read: () => finding })
  if (new Set(recognized).size < recognized.length) return refused('Duplicate evidence CSV headers')
  const indexes = new Map(fields.map(field => [
    field, columns[field].map(name => names.indexOf(name)).filter(index => index >= 0),
  ]))
  if (!(['qualified','won','booked','amount'] as const).some(field => indexes.get(field)?.length))
    return refused('Supply a recognized qualification date, won date, booked value or amount column.')
  if (indexes.get('paid')?.length && !indexes.get('amount')?.length)
    return refused('A payment date column requires a recognized Amount column.')
  return { read(cells, record) {
    if (cells.length !== names.length) return `Record ${record} has the wrong number of columns.`
    const row = { row: record } as Source
    for (const [field,positions] of indexes) {
      try {
        const values = new Set(positions.map(position => cells[position].trim()).filter(Boolean).map(value => {
          if (field === 'account' || field === 'mappedAccount') return accountId(value)
          if (field === 'currency') return value.toUpperCase()
          if (field === 'campaign' && /^none$/i.test(value)) return 'none'
          return value
        }))
        if (values.size > 1) return `Record ${record} has conflicting columns for ${columns[field][0]}.`
        row[field] = values.values().next().value ?? ''
      } catch {
        return `Record ${record} has an invalid ${columns[field][0]}.`
      }
    }
    return row
  } }
}

/** Whether a sales file has a column for money received. Without it nobody can say what a customer still owes. */
export const hasPayments = (head: string[]) => head.some(cell => cell.trim() === columns.amount[0])

/** A blank cell under a recognised heading is different from a column the file never supplied. */
export function stagesOf(source: string | string[]) {
  const names = (typeof source === 'string' ? csvHeader(source) : source).map(cell => cell.trim())
  const has = (stage: 'qualified' | 'won' | 'booked') => columns[stage].some(name => names.includes(name))
  return { qualified: has('qualified'), won: has('won'), booked: has('booked') }
}

/** Only dated wins can carry a booked amount. */
export const canCountBooked = ({ stages }: Evidence) => stages?.booked !== false && stages?.won !== false
export const noQualification = 'Qualified-lead coverage is unavailable because the sales file has no Qualified date column.'

/** Keep the numeric credit totals separate from what the file can show. */
export function measured(evidence: Evidence, totals: Pick<Comparison, 'qualified' | 'won' | 'booked'>) {
  return {
    qualified: evidence.stages?.qualified === false ? null : totals.qualified,
    won: evidence.stages?.won === false ? null : totals.won,
    booked: canCountBooked(evidence) ? totals.booked : null,
  }
}

/** Recover missing column information from this revision's own headings, without reconciling the saved rows again. */
export function readSnapshot(snapshot: string, input: () => Submission): Report {
  const report = JSON.parse(snapshot) as Report, { evidence } = report
  const head = evidence.stages ? undefined : csvHeader(input().evidenceCsv)
  if (head) {
    evidence.stages = stagesOf(head)
    const { qualified } = evidence.stages
    for (const campaign of report.campaigns) {
      Object.assign(campaign, measured(evidence, campaign))
      if (!qualified) campaign.costPerQualified = null
    }
    // Remove the generated claims about missing columns. Keep the recorded review as written.
    if (!qualified) {
      report.unmatchedSpend = null
      report.reasons = report.reasons.filter(line => !line.startsWith('Qualified-lead coverage') &&
        !line.startsWith('Spend without a matched qualified lead:') && !line.includes('reports conversions at the ad network and has no matched qualified leads.'))
      report.reasons.unshift(noQualification)
    }
    if (!canCountBooked(evidence)) report.reasons = report.reasons.filter(line => !line.startsWith('Booked value coverage in '))
  }
  // Before 0.1.41 a comparison did not say that its sales file had no payments.
  if (!evidence.noPayments && evidence.matches.length && !evidence.exceptions?.some(item => item.kind === 'net') && evidence.matches.every(match => !match.net) &&
    !hasPayments(head ?? csvHeader(input().evidenceCsv))) {
    evidence.noPayments = true
    for (const campaign of report.campaigns) campaign.returnOnSpend = null
  }
  return report
}

/** Where a person can stand in a sales export: the contact ID, IDs that link rows, and columns Trivet does not read, such as a name.
 * The days they first wrote and ordered let an owner recognise them on their own papers. */
export function personColumns(head: string[]): { contact: number[]; links: {at: number; kind: string}[]; other: number[]; wrote: number[]; ordered: number[] } {
  const names = head.map(cell => cell.trim())
  const at = (known: readonly string[]) => names.flatMap((name, index) => known.includes(name) ? [index] : [])
  return { contact: at(columns.contact), links: ([columns.deal, columns.receipt, columns.click] as const).flatMap(names => at(names).map(at => ({at,kind:names[0]}))),
    other: names.flatMap((name, index) => headers.has(name) ? [] : [index]), wrote: at(columns.interaction), ordered: at(columns.won) }
}

export function removeRows(grid: string[][], target: ErasureTarget): string[][] {
  if (target.kind === 'row') return grid.filter((_, index) => index === 0 || index + 1 !== target.row)
  const names = grid[0]?.map(cell => cell.trim()) ?? []
  const aliases: readonly string[] = columns[target.kind]
  const indexes = names.flatMap((name, index) => aliases.includes(name) ? [index] : [])
  const id = target.id.trim()
  if (!id) return grid
  return grid.filter((cells, index) => index === 0 || !indexes.some(column => cells[column]?.trim() === id))
}

export function day(value: string): number {
  const millis = Date.parse(value)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(millis) &&
    new Date(millis).toISOString().slice(0, 10) === value ? millis / 86_400_000 : NaN
}

export function micros(value: string): number | null {
  const parts = /^([+-]?)(\d*)(?:\.(\d{0,6}))?$/.exec(value)
  if (!parts || !(parts[2] || parts[3])) return null
  const digits = parts[2] + (parts[3] ?? '').padEnd(6, '0')
  const amount = Number(parts[1] + digits)
  return Number.isSafeInteger(amount) ? amount || 0 : null
}
