import { SourceError, fromSource } from './source-error.ts'
import type { Submission, Decision, Report } from './model.ts'
import { history } from './history.ts'
import { evidence } from './evidence.ts'
import { compare } from './decision.ts'

export function reconcile(input: Submission): Report {
  const { historyCsv, evidenceCsv, ...period } = input
  const { campaigns, days, spend: total, variance, findings, incompleteSpend } = fromSource('historyCsv',() => history(input))
  const spend = { campaigns, ...(days ? {days} : {}), spend: total, variance, findings, incompleteSpend }
  if (!spend.campaigns.length) throw new SourceError('historyCsv',spend.findings[0] || 'Supply a campaign row for this account and month.')
  const outcomes = fromSource('evidenceCsv',() => evidence(input, spend))
  if (!outcomes.matches.length && outcomes.findings.length) throw new SourceError('evidenceCsv',outcomes.findings[0])
  const report = compare(period, spend, outcomes)
  if (new TextEncoder().encode(JSON.stringify([report,input])).byteLength > 1800000)
    throw Error('The comparison is too large. Limit both exports to the selected account and month.')
  return report
}

export type Summary = Pick<Decision, 'id' | 'actor' | 'recorded'> & { month: string; account: string }

export async function recent(db: D1Database): Promise<Summary[]> {
  const rows = await db.prepare('SELECT id,account,month,actor,recorded FROM trivet_decisions ORDER BY recorded DESC, rowid DESC LIMIT 50').all<Summary>()
  return rows.results
}

export async function load(db: D1Database, id: string) {
  const row = await db.prepare('SELECT id,recorded,actor,actor_id AS actorId,snapshot,sources FROM trivet_decisions WHERE id=?').bind(id)
    .first<{ id: string; recorded: string; actor: string; actorId: string | null; snapshot: string; sources: string }>()
  if (!row) return null
  const { snapshot, sources, ...meta } = row
  return { decision: { ...meta, report: JSON.parse(snapshot) as Report }, input: JSON.parse(sources) as Submission }
}
