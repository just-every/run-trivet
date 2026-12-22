import type { Commitment } from '../adbuy/store.ts'
import { amount, escape } from '../close/format.ts'
import { unsuperseded } from './drafts.ts'
import type { Outside } from './proposal.ts'

/** What the latest budget draft for this month says is already spent or promised elsewhere, beside what was bought here. */
export async function outsideThisMonth(db: D1Database, commitments: Commitment[], now: number) {
  const month = new Date(now).toISOString().slice(0,7)
  const row = await db.prepare(`SELECT id,json_extract(proposal,'$.currency') AS currency,json_extract(proposal,'$.outside') AS outside FROM trivet_budget_drafts
    WHERE json_extract(proposal,'$.month')=? AND json_type(proposal,'$.outside')='object' AND ${unsuperseded} ORDER BY rowid DESC LIMIT 1`)
    .bind(month).first<{id: string; currency: string; outside: string}>()
  if (!row) return null
  const outside = JSON.parse(row.outside) as Outside
  const committedHereMicros = commitments.find(({currency}) => currency === row.currency)?.committedMicros ?? 0
  return {month,budgetId:row.id,currency:row.currency,...outside,committedHereMicros,
    leftMicros:outside.limitMicros === undefined ? null : outside.limitMicros-outside.spentMicros-outside.promisedMicros-committedHereMicros}
}

/** Reported by whoever saved the draft. Trivet did not measure it. */
export function outsideText(outside: Outside, currency: string) {
  const money = (micros: number) => escape(amount(currency)(micros))
  return `${money(outside.spentMicros)} spent through ${escape(outside.through)} and ${money(outside.promisedMicros)} more promised outside Trivet, from ${escape(outside.source)}.${
    outside.limitMicros === undefined ? '' : ` The limit for the month is ${money(outside.limitMicros)}.`}`
}
