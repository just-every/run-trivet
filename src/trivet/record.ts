import { runningPair } from '../modules/agent-door/pairing.ts'
import { prepareBearerWrite, type ToolContext } from '../modules/agent-door/index.ts'
import type { EventActor } from '../modules/agent-door/types.ts'
import { retire } from '../modules/agent-door/retired-refs.ts'
import type { Report, Submission } from './model.ts'
import { readSaved } from './evidence/source.ts'
import { currentComparison, unreplaced } from './decision/revisit.ts'

const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2,'0')).join('')
export const newId = () => hex(crypto.getRandomValues(new Uint8Array(32)))

export async function agentDecisionId(person: string, agent: string, key: string) {
  const intent = JSON.stringify(['trivet.decision.record',person,agent,key])
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(intent))))
}

function label(actor: Extract<EventActor, {kind: 'person' | 'agent'}>) {
  return actor.kind === 'person' ? actor.person.name : actor.label
}

export class RecordConflict extends Error {}
export class RevisionConflict extends Error {}
export class RecordPaused extends Error {}

export async function save(db: D1Database, input: Submission, report: Report,
  actor: Extract<EventActor, {kind: 'person' | 'agent'}>, id = newId(), ctx?: ToolContext) {
  const recorded = new Date().toISOString()
  const actorId = actor.kind === 'person' ? actor.person.id : actor.for.id
  const sources = JSON.stringify(input)
  const parent = report.revision?.id === id ? report.revision.supersedes : null
  const snapshot = JSON.stringify(parent ? report : {...report,revision:undefined})
  const uri = 'trivet://decision/' + id
  const eventId = 'trivet-record-' + id
  const event = await retire(db,{id:eventId,type:'decision.recorded',uri,actor,at:recorded,decision:id})
  // Check the reviewed ID in the insert itself. A browser edit replaces the current comparison. An agent can
  // explicitly revise an independent decision, but must still cover all its campaigns.
  const canReplace = actor.kind === 'person' ? `? = (${currentComparison})` :
    `EXISTS(SELECT 1 FROM trivet_decisions p WHERE p.id=? AND p.account=? AND p.month=? AND ${unreplaced}
      AND NOT EXISTS(SELECT 1 FROM json_each(p.snapshot,'$.campaigns') old
        WHERE json_extract(old.value,'$.campaign') NOT IN (SELECT value FROM json_each(?))))`
  // This batch commits one domain event with its decision. An interrupted Base
  // receipt cannot leave a decision without its event or emit another on retry.
  const sql = `INSERT INTO trivet_decisions(id,recorded,actor,account,month,snapshot,sources,actor_id)
      SELECT ?,?,?,?,?,?,?,? WHERE (?=0 OR NOT EXISTS(
        SELECT 1 FROM agent_door_state WHERE id=1 AND
          (local_paused=1 OR json_extract(envelope,'$.paused')=1)))
      AND (? IS NULL OR ${canReplace})
      AND NOT EXISTS(SELECT 1 FROM trivet_decisions WHERE id=?)`
  const values = [id,recorded,label(actor),input.account,input.month,snapshot,sources,actorId,Number(actor.kind === 'agent'),
    parent,parent,input.account,input.month,...(actor.kind === 'agent' ? [parent ? JSON.stringify(report.campaigns.map(c=>c.campaign)) : null] : []),id]
  if (actor.kind === 'agent' && !ctx) throw new RecordPaused()
  const effect = ctx ? prepareBearerWrite(ctx, sql + ` AND EXISTS(
    SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin'))
    AND (? IS NULL OR ${runningPair}) AND`,
    ...values,actorId,ctx.consent ?? null) : db.prepare(sql).bind(...values)
  const publish = db.prepare(`INSERT INTO agent_door_events(id,uri,event) SELECT ?,?,${event.sql}
      WHERE changes()=1
      ON CONFLICT(id) DO NOTHING`).bind(eventId,uri,event.value)
  if (ctx?.approvalBatch) await ctx.approvalBatch(effect,[publish])
  else await db.batch([effect,publish])
  const saved = await db.prepare('SELECT actor_id,snapshot,sources FROM trivet_decisions WHERE id=?').bind(id)
    .first<{actor_id:string;snapshot:string;sources:string}>()
  if (!saved && parent) throw new RevisionConflict()
  if (!saved && actor.kind === 'agent') throw new RecordPaused()
  if (!saved || saved.actor_id !== actorId || saved.sources !== sources) throw new RecordConflict()
  // The files, the review and what it replaces are the whole request. The rest is derived, and a later version can word it differently.
  const kept = readSaved(saved.snapshot, () => input)
  const asked = ({review,revisit}: Report, replaces?: string|null) => JSON.stringify([review,revisit,replaces ?? null])
  if (asked(kept,kept.revision?.supersedes) !== asked(report,parent)) throw new RecordConflict()
  return {id,report:kept}
}
