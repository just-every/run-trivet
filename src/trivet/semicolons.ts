import { parseCsv, writeRows } from './csv.ts'
import { fromSource, SourceError, type Source } from './source-error.ts'

/** Columns that hold numbers, by the start of their heading. Everything else, such as an ID, stays as it came. */
const numeric = /^(cost|amount|booked|deal amount|clicks|link clicks|impr|conversions|conv\.|results)/i
const heading = (cell: string) => numeric.test(cell) || /\bdate\b/i.test(cell)
const commaDecimal = /^[+-]?(\d+,\d{1,2}|\d+,\d{4,}|\d{1,3}(\.\d{3})+,\d+)$/, dotDecimal = /^[+-]?(\d+\.\d{1,2}|\d+\.\d{4,}|\d{1,3}(,\d{3})+\.\d+)$/
const either = /^[+-]?\d{1,3}([.,]\d{3})+$/

/** The line with the headings decides. A title or a note can hold either character. */
function bySemicolons(text: string) {
  for (const line of text.slice(0,20_000).split(/\r?\n/,10)) {
    const [semicolons,commas] = [';',','].map(separator => {
      const cells = line.split(separator).map(cell => cell.replace(/^[\s"\uFEFF]+|[\s"]+$/g,''))
      return cells.length > 1 && cells.some(heading) ? cells.length : 0
    })
    if (semicolons || commas) return semicolons > commas
  }
  return false
}

/**
 * A spreadsheet in a country that writes 1.234,56 separates its cells by semicolons. The same file with commas between the cells
 * and points in the numbers, so that everything after this reads one form. Any other file comes back as it is.
 */
export function asCommas(text: string, source: Source): string {
  if (!bySemicolons(text)) return text
  const table = fromSource(source,() => parseCsv(text,';')), start = table.findIndex(row => row.length > 1 && row.some(cell => heading(cell.trim())))
  const at = table[start].flatMap((name,i) => numeric.test(name.trim()) ? [i] : []), rows = table.slice(start+1), numbers = rows.flatMap(row => at.map(i => (row[i] ?? '').trim()))
  const comma = numbers.some(value => commaDecimal.test(value)), dot = numbers.some(value => dotDecimal.test(value))
  if (comma && dot || !comma && !dot && numbers.some(value => either.test(value)))
    throw new SourceError(source,'This file is separated by semicolons, and its numbers do not show whether 1,234 is a thousand or a little more than one. Save it with commas between the cells and a point before the cents.',true)
  if (comma) for (const row of rows) for (const i of at) {
    const value = (row[i] ?? '').trim()
    if (commaDecimal.test(value) || either.test(value)) row[i] = value.replaceAll('.','').replace(',','.')
  }
  return writeRows(table)
}
