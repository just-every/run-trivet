import { costNumber, metricNames } from './rows.ts'
import type { Gap, Metrics, SourceRow } from './rows.ts'
import { idText } from '../model.ts'

type Metric = typeof metricNames[number]

export interface ActiveRow extends SourceRow {
  groupKey: string
}

export function grouped<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const id = key(item)
    const members = groups.get(id)
    if (members) members.push(item)
    else groups.set(id, [item])
  }
  return groups
}

// Keep the provider's int64 values exact until the caller chooses its output format.
export function reconcileCosts(control: bigint, costs: bigint[]) {
  const spend = costs.reduce((a, b) => a + b, 0n)
  return {spend, variance: control - spend}
}

export function sum(values: number[], field: Metric): number {
  if (field === 'cost') return costNumber(values.reduce((a, b) => a + BigInt(b), 0n))
  const total = values.reduce((a, b) => a + b, 0)
  if (!Number.isFinite(total) || field !== 'conversions' && !Number.isSafeInteger(total)) {
    throw new RangeError(`History ${field} total is outside the safe range.`)
  }
  return total
}

function summed(rows: Metrics[], field: Metric): number | null {
  const values = rows.flatMap(row => row[field] ?? [])
  return values.length && (field === 'cost' || values.length === rows.length)
    ? sum(values, field) : null
}

export function totals(rows: Metrics[]): Metrics {
  return {
    cost: summed(rows, 'cost'), clicks: summed(rows, 'clicks'),
    impressions: summed(rows, 'impressions'), conversions: summed(rows, 'conversions'),
  }
}

export function difference(a: number, b: number, field: Metric): number {
  if (field === 'cost') return costNumber(BigInt(a) - BigInt(b))
  const delta = a - b
  if (field !== 'conversions') return delta
  if (!Number.isFinite(delta)) throw new RangeError('History conversion difference is outside the safe range.')
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b)) * 4
  return Math.abs(delta) <= tolerance ? 0 : Number(delta.toPrecision(12))
}

export function newer(a: SourceRow, b: SourceRow): number {
  return a.extracted.localeCompare(b.extracted) || a.row - b.row
}

export function revisions(rows: SourceRow[], headers: string[], findings: string[], gap: Gap): ActiveRow[] {
  const identities = new Map<string, Set<string>>()
  const dimensions = [
    ['group', 'groupName'], ['actionId', 'action'],
  ] as const
  const nameKey = (row: SourceRow, name: string, value: string) =>
    JSON.stringify([row.campaign, row.total, name, value])
  for (const row of rows) {
    for (const [id, name] of dimensions) {
      if (!row[id] || !row[name]) continue
      const key = nameKey(row, name, row[name])
      const ids = identities.get(key) ?? new Set<string>()
      ids.add(row[id])
      identities.set(key, ids)
    }
  }
  const resolved: { row: SourceRow; group: string; action: string }[] = []
  for (const row of rows) {
    const keys = dimensions.map(([id, name]) => {
      if (row[id]) return `id:${row[id]}`
      if (!row[name]) return ''
      const ids = identities.get(nameKey(row, name, row[name]))
      if (ids?.size === 1) return `id:${[...ids][0]}`
      if (ids && ids.size > 1) return null
      return `name:${row[name]}`
    })
    const [group, action] = keys
    if (group === null || action === null) {
      gap(`Row ${row.row} has an ambiguous ad group or conversion action name and needs an ID.`)
      continue
    }
    resolved.push({ row, group, action })
  }
  const keys = grouped(resolved, ({ row, group, action }) =>
    JSON.stringify([row.campaign, row.total, row.day, group, action]))
  const active: ActiveRow[] = []
  const segmented = headers.flatMap((header, i) =>
    /^(device|(?:ad )?network(?: type)?|click type|hour of day|day of week|conversion source)$/i.test(header.trim()) ? [i] : [])
  for (const group of keys.values()) {
    const split = segmented.find(i => new Set(group.map(({ row }) => row.cells[i].trim())).size > 1)
    if (split !== undefined) {
      gap(`Rows ${group.map(({ row }) => row.row).join(', ')} have ambiguous ${headers[split]} segments at the same history grain.`)
      continue
    }
    group.sort((a, b) => newer(a.row, b.row))
    const last = group[group.length - 1]
    // One download names a campaign once for a time. Two rows that differ are parts of it, split by a column that Trivet does not read,
    // or two campaigns under one damaged ID. Neither row is the whole.
    const parts = group.filter(({ row }) => row.extracted === last.row.extracted)
    if (!last.row.total && parts.some(({ row }) => row.cells.some((cell, i) => cell.trim() !== last.row.cells[i].trim()))) {
      gap(`Rows ${parts.map(({ row }) => row.row).join(', ')} give one campaign different figures for the same time, so its spend is not counted. Download the report without a breakdown by device, placement, age, ad set or ad, and never from a file that a spreadsheet has saved.`)
      continue
    }
    // Use the resolved group to match independently exported ID and name rows.
    active.push({ ...last.row, groupKey: last.group })
    for (let i = 1; i < group.length; i++) {
      const before = group[i - 1].row
      const after = group[i].row
      const changed = headers.flatMap((header, j) => before.cells[j] === after.cells[j] ? [] :
        [header]).length
      findings.push(changed
        ? `Row ${after.row} amends row ${before.row}.`
        : `Row ${after.row} repeats row ${before.row}.`)
    }
  }
  return active
}

function groupMetrics(rows: SourceRow[], label: string, findings: string[], gap: Gap): Metrics {
  const base = rows.find(row => !row.action && !row.actionId)
  const actions = rows.filter(row => row.action || row.actionId)
  const value = (field: Metric): number | null => {
    if (field === 'conversions') {
      const segmented = summed(actions, field)
      if (base?.conversions != null && segmented !== null &&
          difference(base.conversions, segmented, field) !== 0) {
        findings.push(`${label} reports ${base.conversions} aggregate conversions and ${segmented} across conversion actions.`)
      }
      return base?.conversions ?? segmented
    }
    const values = new Set(actions.flatMap(row => row[field] ?? []))
    const aggregate = base?.[field] ?? null
    if (aggregate !== null) {
      if ([...values].some(value => value !== aggregate)) {
        findings.push(`${label} reports aggregate ${field} of ${aggregate} and differing action row values (${[...values].join(', ')}).`)
      }
      return aggregate
    }
    if (values.size > 1) {
      gap(`${label} has ambiguous ${field} on action rows (${[...values].join(', ')}).`)
      return null
    }
    return [...values][0] ?? null
  }
  return {
    cost: value('cost'), clicks: value('clicks'),
    impressions: value('impressions'), conversions: value('conversions'),
  }
}

export function rollup(rows: ActiveRow[], label: string, findings: string[], gap: Gap): Metrics & { costIncomplete: boolean } {
  const groups = grouped(rows, row => row.groupKey)
  const campaign = groups.get('')
  const groupTotals = [...groups].flatMap(([id, group]) => id ? [groupMetrics(group, `${label} ad group ${idText(id.slice(id.indexOf(':') + 1))}`, findings, gap)] : [])
  const fallback = totals(groupTotals)
  const base = campaign ? groupMetrics(campaign, label, findings, gap) : null
  if (base && groupTotals.length) {
    for (const field of metricNames) {
      const a = base[field]
      const b = fallback[field]
      if (a !== null && b !== null && difference(a, b, field)) {
        findings.push(`${label} reports campaign ${field} of ${a} and an ad group subtotal of ${b}.`)
      }
    }
  }
  const costIncomplete = base?.cost == null && (!groupTotals.length || groupTotals.some(group => group.cost === null))
  if (costIncomplete) {
    findings.push(`${label} has incomplete cost in rows ${rows.map(row => row.row).join(', ')}.`)
  }
  return {
    costIncomplete, cost: base?.cost ?? fallback.cost, clicks: base?.clicks ?? fallback.clicks,
    impressions: base?.impressions ?? fallback.impressions, conversions: base?.conversions ?? fallback.conversions,
  }
}
