// Handle spreadsheet quoting without changing source identifiers or line endings.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false, ended = false
  const column = () => { row.push(field); field = ''; ended = false }
  const finish = () => {
    column()
    if (row.length > 1 || row[0].trim()) rows.push(row)
    row = []
  }
  for (let i = text.startsWith('\uFEFF') ? 1 : 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char !== '"') field += char
      else if (text[i+1] === '"') { field += '"'; i++ }
      else { quoted = false; ended = true }
    } else if (char === ',') column()
    else if (char === '\r' || char === '\n') {
      finish()
      if (char === '\r' && text[i+1] === '\n') i++
    } else if (char === '"' && !field && !ended) quoted = true
    else if (char === '"' || ended) throw Error('Invalid CSV quoting in record ' + (rows.length + 1))
    else field += char
  }
  if (quoted) throw Error('A quoted CSV field is incomplete.')
  finish()
  return rows
}

export function writeRows(grid: string[][]): string {
  return grid.map(cells => cells.map(cell => !cell || /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell)
    .join(',')).join('\r\n')
}
