import type { ValueException } from '../model.ts'
import { micros } from './source.ts'
import type { ScopedRow } from './scope.ts'

export const currencyCode = /^[A-Z]{3}$/

export function withhold(exceptions: ValueException[], rows: ScopedRow[], field: 'booked' | 'amount', reason: string) {
  const amounts = new Map<string, ValueException['amounts'][number]>()
  for (const row of rows) {
    row.notes.add(reason)
    const value = row.source[field]
    const amount = value ? micros(value) : null
    if (amount === null) continue
    const currency = currencyCode.test(row.source.currency) ? row.source.currency : null
    const item = { currency, micros: amount }
    amounts.set(JSON.stringify(item),item)
  }
  exceptions.push({kind:field === 'amount' ? 'net' : 'booked',rows:rows.map(row=>row.source.row),reason,amounts:[...amounts.values()]})
}

export function money(rows: ScopedRow[], field: 'amount' | 'booked', exceptions: ValueException[]) {
  const declared = rows.filter(row => row.source[field])
  const values = declared.flatMap(row => {
    const amount = micros(row.source[field])
    const currency = row.source.currency
    return amount === null || !currencyCode.test(currency) ? [] : [{ row, amount, currency }]
  })
  // When billing repeats the same amount on a contact-only row, keep the
  // entry that actually names the order. The sparse copy stays a duplicate
  // whichever way the file is sorted.
  const explicit = values.find(({ row }) => row.cohort === 'selected' && row.source.deal)
  const first = explicit ?? values.find(({ row }) => row.cohort === 'selected') ?? values[0]
  if (values.length < declared.length) {
    withhold(exceptions, rows, field, 'Invalid amount or missing native currency')
    return
  }
  if (!first) return
  if (values.some(value => value.amount !== first.amount || value.currency !== first.currency)) {
    withhold(exceptions, rows, field, 'Conflicting ' + field + ' or currency for the same ID')
    return
  }
  for (const value of values) if (value !== first) value.row.notes.add('Repeated ' + field + ' for the same ID')
  return first
}
