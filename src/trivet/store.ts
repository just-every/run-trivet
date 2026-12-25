import { SourceError, fromSource, mostStored, tooLarge } from './source-error.ts'
import type { Submission, Decision, Report } from './model.ts'
import { history } from './history.ts'
import { evidence } from './evidence.ts'
import { readSaved } from './evidence/source.ts'
import { compare } from './decision.ts'
import { unreplaced } from './decision/revisit.ts'

export function reconcile(input: Submission): Report {
  const { historyCsv, evidenceCsv, ...period } = input
  const { campaigns, days, spend: total, variance, findings, incompleteSpend } = fromSource('historyCsv',() => history(input))
  const spend = { campaigns, ...(days ? {days} : {}), spend: total, variance, findings, incompleteSpend }
  if (!spend.campaigns.length) throw new SourceError('historyCsv',spend.findings[0] || 'Supply a campaign row for this account and month.')
  const outcomes = fromSource('evidenceCsv',() => evidence(input, spend))
  if (!outcomes.matches.length && outcomes.findings.length) throw new SourceError('evidenceCsv',outcomes.findings[0])
  const report = compare(period, spend, outcomes)
  checkSize(report,input)
  return report
}

export function checkSize(report: Report, input: Submission) {
  if (new TextEncoder().encode(JSON.stringify([report,input])).byteLength > mostStored) throw tooLarge()
}

/** Saved comparisons to read together. One can hold 1.8 MB and takes several times that while it is read. */
export function* inPages<T extends {size: number}>(rows: T[]): Generator<T[]> {
  let page: T[] = [], size = 0
  for (const row of rows) {
    if (page.length === 50 || page.length && size+row.size > 3_000_000) { yield page; page = []; size = 0 }
    page.push(row)
    size += row.size
  }
  if (page.length) yield page
}

export type Summary = Pick<Decision, 'id' | 'actor' | 'recorded'> & { month: string; account: string; imported?: string; replaced?: true }

/** For the page: the months as they stand now, newest first, and below them the versions that were replaced. */
export async function recent(db: D1Database): Promise<Summary[]> {
  const {results} = await db.prepare(`SELECT ${summaryColumns} FROM trivet_decisions ORDER BY replaced,month DESC,recorded DESC,rowid DESC LIMIT 50`).all<Listed>()
  return results.map(summary)
}

type Listed = Omit<Summary,'replaced'> & {imported: string|null; replaced: number}
const summaryColumns = `id,account,month,actor,recorded,json_extract(snapshot,'$.imported.source') AS imported,NOT (${unreplaced}) AS replaced`
const summary = ({imported,replaced,...row}: Listed): Summary => ({...row,...(imported ? {imported} : {}),...(replaced ? {replaced:true as const} : {})})

export async function decisionPage(db: D1Database, cursor?: string) {
  const rows = await db.prepare(`SELECT ${summaryColumns} FROM trivet_decisions
    WHERE ? IS NULL OR (recorded,rowid) < (SELECT recorded,rowid FROM trivet_decisions WHERE id=?)
    ORDER BY recorded DESC, rowid DESC LIMIT 51`).bind(cursor ?? null,cursor ?? null).all<Listed>()
  const decisions = rows.results.slice(0,50).map(summary)
  return {decisions,nextCursor:rows.results.length > 50 ? decisions.at(-1)!.id : null}
}

export async function load(db: D1Database, id: string) {
  const row = await db.prepare('SELECT id,recorded,actor,actor_id AS actorId,snapshot,sources FROM trivet_decisions WHERE id=?').bind(id)
    .first<{ id: string; recorded: string; actor: string; actorId: string | null; snapshot: string; sources: string }>()
  if (!row) return null
  const { snapshot, sources, ...meta } = row, input = JSON.parse(sources) as Submission
  return { decision: { ...meta, report: readSaved(snapshot,() => input) }, input }
}
