import type { EventActor } from '../modules/agent-door/types.ts'
import { retire } from '../modules/agent-door/retired-refs.ts'
import type { Report, Submission } from './model.ts'

const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2,'0')).join('')

export async function agentDecisionId(person: string, agent: string, key: string) {
  const intent = JSON.stringify(['trivet.decision.record',person,agent,key])
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(intent))))
}

function label(actor: Extract<EventActor, {kind: 'person' | 'agent'}>) {
  return actor.kind === 'person' ? actor.person.name : actor.label
}

export class RecordConflict extends Error {}
export class RecordPaused extends Error {}

export async function save(db: D1Database, input: Submission, report: Report,
  actor: Extract<EventActor, {kind: 'person' | 'agent'}>, id = hex(crypto.getRandomValues(new Uint8Array(32)))) {
  const recorded = new Date().toISOString()
  const actorId = actor.kind === 'person' ? actor.person.id : actor.for.id
  const sources = JSON.stringify(input)
  const snapshot = JSON.stringify(report)
  const uri = 'trivet://decision/' + id
  const eventId = 'trivet-record-' + id
  const event = await retire(db,{id:eventId,type:'decision.recorded',uri,actor,at:recorded,decision:id})
  // This batch commits one domain event with its decision. An interrupted Base
  // receipt cannot leave a decision without its event or emit another on retry.
  await db.batch([
    db.prepare(`INSERT INTO trivet_decisions(id,recorded,actor,account,month,snapshot,sources,actor_id)
      SELECT ?,?,?,?,?,?,?,? WHERE ?=0 OR NOT EXISTS(
        SELECT 1 FROM agent_door_state WHERE id=1 AND
          (local_paused=1 OR json_extract(envelope,'$.paused')=1))
      ON CONFLICT(id) DO NOTHING`)
      .bind(id,recorded,label(actor),input.account,input.month,snapshot,sources,actorId,Number(actor.kind === 'agent')),
    db.prepare(`INSERT INTO agent_door_events(id,uri,event) SELECT ?,?,${event.sql}
      WHERE EXISTS(SELECT 1 FROM trivet_decisions WHERE id=? AND sources=? AND actor_id=?)
      ON CONFLICT(id) DO NOTHING`).bind(eventId,uri,event.value,id,sources,actorId),
  ])
  const saved = await db.prepare('SELECT actor_id,snapshot,sources FROM trivet_decisions WHERE id=?').bind(id)
    .first<{actor_id:string;snapshot:string;sources:string}>()
  if (!saved && actor.kind === 'agent') throw new RecordPaused()
  if (!saved || saved.actor_id !== actorId || saved.sources !== sources || saved.snapshot !== snapshot) throw new RecordConflict()
  return {id,report:JSON.parse(saved.snapshot) as Report}
}
