import { changelogRow, evidenceFields, reportRow } from './records.ts'
import { invalid, literal, shape } from './validate.ts'

export const file = shape({
  ...evidenceFields,
  kind: literal('csv'),
  csv: (value, field) => typeof value === 'string' ? value : invalid(field),
})

function rows<T>(table: string[][], columns: string[], read: (row: Record<string, string>, field: string) => T): T[] {
  const [header, ...body] = table
  const names = header?.map(cell => cell.trim())
  if (!names || !body.length || names.length !== columns.length ||
      columns.some(name => !names.includes(name))) invalid('csv headers or rows')
  return body.map((cells, index) => {
    const field = `csv row ${index + 2}`
    if (cells.length !== names.length) invalid(field)
    const row = Object.fromEntries(names.map((name, position) => [name, cells[position].trim()]))
    return read(row, field)
  })
}

export function csvEvidence({ kind, csv, ...source }: ReturnType<typeof file>, table: string[][]) {
  if (source.source === 'opteo') {
    return {
      ...source, kind: 'changelog',
      rows: rows(table, ['campaignId', 'changeId', 'occurredOn', 'actor', 'summary'], changelogRow),
    }
  }
  return {
    ...source, kind: 'report',
    rows: rows(table, ['campaignId', 'month', 'currency', 'spendMicros'], (row, field) => {
      if (!/^\d+$/u.test(row.spendMicros)) invalid(`${field}.spendMicros`)
      return reportRow({ ...row, spendMicros: Number(row.spendMicros) }, field)
    }),
  }
}
