import type { Submission, Decision, Report } from './model.ts'
import { history } from './history.ts'
import { evidence } from './evidence.ts'
import { compare } from './decision.ts'

export function reconcile(input: Submission): Report {
  const { historyCsv, evidenceCsv, ...period } = input
  const spend = history(input)
  if (!spend.campaigns.length) throw Error(spend.findings[0] || 'Supply a campaign row for this account and month.')
  const outcomes = evidence(input, spend)
  if (!outcomes.matches.length && outcomes.findings.length) throw Error(outcomes.findings[0])
  const report = compare(period, spend, outcomes)
  if (new TextEncoder().encode(JSON.stringify([report,input])).byteLength > 1800000)
    throw Error('The comparison is too large. Limit both exports to the selected account and month.')
  return report
}

export type Summary = Pick<Decision, 'id' | 'actor' | 'recorded'> & { month: string; account: string }

export async function recent(db: D1Database): Promise<Summary[]> {
  const rows = await db.prepare('SELECT id,account,month,actor,recorded FROM trivet_decisions ORDER BY recorded DESC, id LIMIT 50').all<Summary>()
  return rows.results
}

export async function load(db: D1Database, id: string) {
  const row = await db.prepare('SELECT id,recorded,actor,snapshot,sources FROM trivet_decisions WHERE id=?').bind(id)
    .first<{ id: string; recorded: string; actor: string; snapshot: string; sources: string }>()
  if (!row) return null
  const { snapshot, sources, ...meta } = row
  return { decision: { ...meta, report: JSON.parse(snapshot) as Report }, input: JSON.parse(sources) as Submission }
}

export async function save(db: D1Database, input: Submission, report: Report, actor: string) {
  const sources = JSON.stringify(input)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([actor, sources, report])))
  const id = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('')
  await db.prepare(`INSERT INTO trivet_decisions(id,recorded,actor,account,month,snapshot,sources)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
    .bind(id, new Date().toISOString(), actor, input.account, input.month, JSON.stringify(report), sources).run()
  return id
}
