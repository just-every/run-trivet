import { prepareBearerWrite, ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { runningPair } from '../../modules/agent-door/pairing.ts'
import { managedSpend } from './paid-spend.ts'
import { sourceResults, type Results } from './results.ts'
import type { spendWindow } from './spend.ts'
import type { Campaign, CampaignTag, view } from './store.ts'

export const decisionChoices = ['keep', 'change', 'pause', 'stop'] as const
export type DecisionChoice = typeof decisionChoices[number]
export interface CampaignDecision {
  id: string; campaign: string; recorded: string; choice: DecisionChoice; reasons: string; revisit: string | null
  evidence: ReturnType<typeof decisionEvidence>; actor: string
}

/** The figures a decision rests on. Spend comes from the network, results from the caller. A null is unknown. */
export function decisionEvidence(row: Campaign, state: {read: string; reasons?: string[]; campaign: ReturnType<typeof view>},
  report: Awaited<ReturnType<typeof spendWindow>>, window: {from: string; to: string}, results: Results | null,
  tags: CampaignTag[]) {
  const {revision, status, pending, uncertainty, drift, currency, dailyBudgetMicros, capMicros, headroomMicros, capReached, network_state} = state.campaign
  // Inquiries from other Trivet campaigns are known to belong elsewhere. They are not a gap in this one.
  const elsewhere = new Set(tags.filter(tag => tag.source !== row.source || tag.campaign !== row.key).map(tag => JSON.stringify([tag.source, tag.campaign])))
  const inquiries = results?.inquiries.filter(item => !elsewhere.has(JSON.stringify([item.source?.trim(), item.campaign?.trim()])))
  const joined = results && sourceResults(managedSpend(report, [row], tags, window.from, window.to), {through: results.through, inquiries: inquiries!},
    [{source: row.source, campaign: row.key}])
  // A window the network has not reached yet has no cost. Its 0 is not a figure, as in the results beside it.
  const reached = report.as_of && report.as_of.slice(0, 10) >= window.from
  // Finished days without a figure are missing from the total, so the decision has to name them.
  const notReported = 'coverage' in report && report.coverage && 'not_reported' in report.coverage
    ? [...new Set(report.coverage.not_reported.flatMap(item => item.days))].sort() : []
  const {weeks: _weeks, ...line} = joined?.sources[0] ?? {weeks: null}
  return {
    window: {...window, time_zone: 'UTC', end: 'exclusive'},
    campaign: {read: state.read, reasons: state.reasons ?? [], revision, status, pending, uncertainty, drift, currency, dailyBudgetMicros, capMicros,
      headroomMicros, capReached, network_state},
    spend: {status: report.status, reasons: report.reasons, as_of: report.as_of, totals: reached && report.totals.length ? report.totals : null,
      ...(notReported.length ? {notReported} : {})},
    results: joined && {through: results.through, gaps: joined.gaps, source: 'source' in line ? line : null,
      unattributed: joined.unattributed, outsideWindow: joined.outsideWindow, otherCampaigns: results.inquiries.length - inquiries!.length},
  }
}

const columns = 'id,campaign,recorded,choice,reasons,revisit,evidence,actor'
type Row = Omit<CampaignDecision, 'evidence'> & {evidence: string}
const parse = (row: Row): CampaignDecision => ({...row, evidence: JSON.parse(row.evidence)})

/** The decision this exact request already saved, before any figure is read again. */
export async function savedDecision(db: D1Database, id: string, request: string) {
  const row = await db.prepare(`SELECT ${columns},request FROM trivet_campaign_decisions WHERE id=?`).bind(id).first<Row & {request: string}>()
  if (!row) return null
  const {request: original, ...decision} = row
  if (original !== request) throw new ToolRefusal('idempotency_conflict', 'This idempotency_key already recorded a different campaign decision.')
  return parse(decision)
}

export async function saveDecision(ctx: ToolContext, request: string, decision: Omit<CampaignDecision, 'actor'>) {
  const {id, campaign, recorded, choice, reasons, revisit, evidence} = decision
  const effect = prepareBearerWrite(ctx, `INSERT INTO trivet_campaign_decisions(id,campaign,request,recorded,choice,reasons,revisit,evidence,actor,actor_id)
    SELECT ?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM trivet_campaign_decisions WHERE id=?)
      AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin'))
      AND NOT EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND (local_paused=1 OR json_extract(envelope,'$.paused')=1))
      AND (? IS NULL OR ${runningPair}) AND`,
    id, campaign, request, recorded, choice, reasons, revisit, JSON.stringify(evidence), ctx.actor.label, ctx.person.id, id, ctx.person.id, ctx.consent ?? null)
  if (ctx.approvalBatch) await ctx.approvalBatch(effect)
  else await effect.run()
  const saved = await savedDecision(ctx.db, id, request)
  if (!saved) throw new ToolRefusal('authority_changed', 'Authority changed before this decision was saved. Nothing was recorded.')
  return saved
}

/** How many decisions a read returns for one campaign. Older ones stay saved. */
export const decisionsKept = 20

// A restored backup numbers its rows anew, so only the date says which decision is the latest.
const byAge = `SELECT *,rowid AS saved,row_number() OVER (PARTITION BY campaign ORDER BY recorded DESC,rowid DESC) AS age
    FROM trivet_campaign_decisions WHERE campaign IN (SELECT value FROM json_each(?))`

/** The latest decisions on each campaign, newest first. */
export async function campaignDecisions(db: D1Database, campaigns: string[]) {
  return (await db.prepare(`SELECT ${columns} FROM (${byAge}) WHERE age<=? ORDER BY recorded DESC,saved DESC`)
    .bind(JSON.stringify(campaigns),decisionsKept).all<Row>()).results.map(parse)
}

/** The latest call on each campaign, so a returning agent sees what is due without opening every one. */
export async function latestDecisions(db: D1Database, campaigns: string[]) {
  return (await db.prepare(`SELECT id,campaign,choice,revisit,recorded FROM (${byAge}) WHERE age=1 ORDER BY recorded DESC,saved DESC`)
    .bind(JSON.stringify(campaigns)).all<Pick<CampaignDecision, 'id' | 'campaign' | 'choice' | 'revisit' | 'recorded'>>()).results
}
