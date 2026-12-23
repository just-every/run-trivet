// Handle spreadsheet quoting without changing source identifiers or line endings.
// Fields are cut out of the text whole, because years of ad history hold millions of characters.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [], plain = /[^,\r\n"]*/y
  let row: string[] = [], i = text.startsWith('\uFEFF') ? 1 : 0
  for (;;) {
    const start = i
    if (text[i] === '"') {
      let end = text.indexOf('"',i+1)
      while (end >= 0 && text[end+1] === '"') end = text.indexOf('"',end+2)
      if (end < 0) throw Error('A quoted CSV field is incomplete.')
      row.push(text.slice(start+1,end).replaceAll('""','"'))
      i = end+1
    } else {
      plain.lastIndex = i
      plain.test(text)
      i = plain.lastIndex
      row.push(text.slice(start,i))
    }
    const next = text[i]
    if (next !== undefined && next !== ',' && next !== '\r' && next !== '\n')
      throw Error('Invalid CSV quoting in record ' + (rows.length + 1))
    if (next !== ',') {
      if (row.length > 1 || row[0].trim()) rows.push(row)
      row = []
      if (next === undefined) return rows
    }
    i += next === '\r' && text[i+1] === '\n' ? 2 : 1
  }
}

/** Whether a spreadsheet can take this cell for a formula, also where it splits cells at semicolons or tabs. A number is a number. */
export const readsAsFormula = (cell: string) => !/^[+-]?[\d.,\s]*%?$/.test(cell.trim()) &&
  /(?:^|[;\t\r\n])(?:(?![\t\r\n])[\s"\p{Cc}\p{Cf}])*[=+\-@＝＋－＠]/u.test(cell)

export function writeRows(grid: string[][]): string {
  return grid.map(cells => cells.map(cell => !cell || /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell)
    .join(',')).join('\r\n')
}
