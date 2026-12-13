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

function readRows(grid: string[][]): Source[] {
  const names = grid[0]?.map(cell => cell.trim()) ?? []
  const indexes = fields.map(field => [field, columns[field].map(name => names.indexOf(name))] as const)
  return grid.slice(1).map((cells, index) => {
    // The shared parser omits blank lines, so row is a CSV record ordinal.
    const row = { row: index + 2 } as Source
    for (const [field, positions] of indexes) {
      row[field] = positions.map(position => cells[position]?.trim()).find(Boolean) ?? ''
    }
    return row
  })
}

export function readSource(grid: string[][]): { rows: Source[]; finding?: string } {
  if (!grid.length) return { rows: [] }
  const names = grid[0].map(cell => cell.trim()).filter(name => headers.has(name))
  if (new Set(names).size < names.length) return { rows: [], finding: 'Duplicate evidence CSV headers' }
  if (!names.length) return { rows: [], finding: 'No recognized evidence CSV headers' }
  return { rows: readRows(grid) }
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

export function writeRows(grid: string[][]): string {
  return grid.map(cells => cells.map(cell => !cell || /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell)
    .join(',')).join('\r\n')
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
