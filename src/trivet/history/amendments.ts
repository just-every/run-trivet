import { accountId } from '../account.ts'
import type { HistorySnapshot } from './import.ts'
import type { SourceRow } from './rows.ts'

export interface HistoryChange {
  before: SourceRow | null
  after: SourceRow | null
  fields: { header: string; before: string | null; after: string | null }[]
}

function active(snapshot: HistorySnapshot): Map<string, SourceRow> {
  const rows = new Set(snapshot.activeRows)
  return new Map(snapshot.sourceRows.filter(row => rows.has(row.row)).map(row => [
    JSON.stringify([
      row.campaign, row.total, row.day,
      row.group ? ['id', row.group] : ['name', row.groupName],
      row.actionId ? ['id', row.actionId] : ['name', row.action],
    ]), row,
  ]))
}

export function compareSnapshots(previous: HistorySnapshot, current: HistorySnapshot): HistoryChange[] {
  if (accountId(previous.account) !== accountId(current.account) || previous.month !== current.month ||
      previous.currency.toUpperCase() !== current.currency.toUpperCase() || previous.timeZone !== current.timeZone) {
    throw new Error('History amendments require the same account, month, currency and time zone.')
  }
  const oldRows = active(previous)
  const newRows = active(current)
  const columns = (snapshot: HistorySnapshot, row?: SourceRow) =>
    new Map(snapshot.headers.map((header, i) => [header.trim().toLowerCase(), row?.cells[i] ?? null]))
  const changes: HistoryChange[] = []
  for (const key of new Set([...oldRows.keys(), ...newRows.keys()])) {
    const before = oldRows.get(key)
    const after = newRows.get(key)
    const oldCells = columns(previous, before)
    const newCells = columns(current, after)
    const fields = [...new Set([...oldCells.keys(), ...newCells.keys()])].flatMap(header => {
      const a = oldCells.get(header) ?? null
      const b = newCells.get(header) ?? null
      return a === b ? [] : [{ header, before: a, after: b }]
    })
    if (!before || !after || fields.length) {
      changes.push({ before: before ?? null, after: after ?? null, fields })
    }
  }
  return changes
}
