// Handle spreadsheet quoting without changing source identifiers or line endings.
// Fields are cut out of the text whole, because years of ad history hold millions of characters.
export const parseCsv = (text: string, separator?: ','|';'): string[][] => Array.from(records(text,undefined,separator),({cells}) => cells)
export const csvHeader = (text: string): string[] => records(text).next().value?.cells ?? []

/** A file read one row at a time. Hundreds of thousands of rows as cells take many times the memory of their text. */
export function csvFile(text: string) {
  const starts: number[] = []
  for (const {from} of records(text)) starts.push(from)
  return {length:starts.length,row(i: number): string[] {
    for (const {cells} of records(text,starts[i])) return cells
    return []
  }}
}

function* records(text: string, i = text.startsWith('\uFEFF') ? 1 : 0, separator: ','|';' = ','): Generator<{cells: string[]; from: number}> {
  const plain = separator === ',' ? /[^,\r\n"]*/y : /[^;\r\n"]*/y
  let row: string[] = [], from = i, read = 0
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
    if (next !== undefined && next !== separator && next !== '\r' && next !== '\n')
      throw Error('Invalid CSV quoting in record ' + (read + 1))
    const end = i
    i += next === '\r' && text[i+1] === '\n' ? 2 : 1
    if (next === separator) continue
    if (row.length > 1 || row[0].trim()) {
      read++
      yield {cells:row,from}
    }
    if (end >= text.length) return
    row = []
    from = i
  }
}

/** Whether a spreadsheet can take this cell for a formula, also where it splits cells at semicolons or tabs. A number is a number. */
export const readsAsFormula = (cell: string) => !/^[+-]?[\d.,\s]*%?$/.test(cell.trim()) &&
  /(?:^|[;\t\r\n])(?:(?![\t\r\n])[\s"\p{Cc}\p{Cf}])*[=+\-@＝＋－＠]/u.test(cell)

export function writeRows(grid: string[][]): string {
  return grid.map(cells => cells.map(cell => !cell || /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell)
    .join(',')).join('\r\n')
}
