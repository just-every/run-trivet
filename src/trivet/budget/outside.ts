import { amount, escape, rounded } from '../close/format.ts'
import { unsuperseded } from './drafts.ts'
import type { Outside } from './proposal.ts'

export type Told = Outside & {budgetId: string; currency: string}

/** Money spent or promised elsewhere this month, as budget drafts say. Only the latest draft counts, for an account the latest in its currency, so the answer names the others. */
export async function toldOutside(db: D1Database, month: string, currency?: string) {
  const {results} = await db.prepare(`SELECT id,json_extract(proposal,'$.currency') AS currency,json_extract(proposal,'$.outside') AS outside FROM trivet_budget_drafts
    WHERE json_extract(proposal,'$.month')=? AND json_type(proposal,'$.outside')='object' AND ${unsuperseded} ORDER BY recorded DESC,rowid DESC`)
    .bind(month).all<{id: string; currency: string; outside: string}>()
  const all = results.map((row): Told => ({budgetId:row.id,currency:row.currency,...JSON.parse(row.outside) as Outside}))
  const told = all.find(draft => !currency || draft.currency === currency), drafts = all.filter(draft => draft !== told)
  return told ? {told,...(drafts.length ? {notCounted:{drafts,
    says:'More than one budget draft for this month holds money spent or promised elsewhere. Only the latest counts. If the others are true as well, revise the latest so that it holds the sum.'}} : {})} : null
}

/** Reported by whoever saved the draft. Trivet did not measure it. */
export function outsideText(outside: Outside, month: string, currency: string, format: typeof amount | typeof rounded = amount) {
  const money = (micros: number) => escape(format(currency)(micros))
  // A draft saved on the first morning knows no day of its month yet. That is not a month without spending.
  const spent = outside.through.slice(0,7) < month ? `no day of ${month} is reported yet, the last one is ${escape(outside.through)}, and ${money(outside.promisedMicros)} is`
    : `${money(outside.spentMicros)} spent through ${escape(outside.through)} and ${money(outside.promisedMicros)} more`
  return `${spent} promised outside Trivet, from ${escape(outside.source)}.${
    outside.limitMicros === undefined ? '' : ` The limit for the month is ${money(outside.limitMicros)}.`}`
}

/** For the draft alone. What was bought through Trivet comes on top and is on the Campaigns page. */
export function againstLimit({spentMicros,promisedMicros,limitMicros}: Outside, currency: string) {
  if (limitMicros === undefined) return ''
  const left = limitMicros-spentMicros-promisedMicros, money = escape(amount(currency)(Math.abs(left)))
  return left < 0 ? ` <strong>Spent and promised together are ${money} over the limit.</strong>` : ` <strong>${money}</strong> of it is neither spent nor promised there.`
}
