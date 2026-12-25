import { runningPair } from '../../modules/agent-door/pairing.ts'
import { prepareBearerWrite, ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { retire } from '../../modules/agent-door/retired-refs.ts'
import type { Proposal } from './proposal.ts'

export type Draft = {
  id:string; previousId:string|null; revision:number; recorded:string; actor:string; proposal:Proposal
}

export async function draftId(ctx: ToolContext, key: string) {
  const intent = JSON.stringify(['trivet.budget.save',ctx.person.id,ctx.agent.id,key])
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(intent))
  return Array.from(new Uint8Array(bytes),n => n.toString(16).padStart(2,'0')).join('')
}

export async function loadDraft(db: D1Database, id: string): Promise<Draft|null> {
  const row = await db.prepare(`SELECT id,previous_id AS previousId,revision,recorded,actor,proposal
    FROM trivet_budget_drafts WHERE id=?`).bind(id).first<Omit<Draft,'proposal'> & {proposal:string}>()
  return row && {...row,proposal:JSON.parse(row.proposal)}
}

export type Revision = Omit<Draft,'proposal'> & Omit<Proposal,'rationale'>

export const unsuperseded = 'NOT EXISTS(SELECT 1 FROM trivet_budget_drafts later WHERE later.previous_id=trivet_budget_drafts.id)'

/** The latest version of each budget, newest first, for an agent that no longer has the IDs. With months, only the budgets for these. */
export async function latestDrafts(db: D1Database, most = 50, from = '0000-00', to = '9999-12') {
  const {results} = await db.prepare(`SELECT id,previous_id AS previousId,revision,recorded,actor,proposal
    FROM trivet_budget_drafts WHERE ${unsuperseded} AND json_extract(proposal,'$.month') BETWEEN ? AND ? ORDER BY recorded DESC,rowid DESC LIMIT ?`).bind(from,to,most+1).all<Omit<Draft,'proposal'> & {proposal:string}>()
  return {drafts:results.slice(0,most).map(row => ({...row,proposal:JSON.parse(row.proposal) as Proposal})),complete:results.length <= most}
}

export async function draftChains(db: D1Database) {
  // A unique predecessor reference makes each leaf the head of one display group.
  // This order sorts the groups only. Even a very old parent belongs in its chain.
  // A restored backup numbers its rows anew, so the date comes before the row number.
  const {results} = await db.prepare(`SELECT id,previous_id AS previousId,revision,recorded,actor,
    json_extract(proposal,'$.month') AS month, json_extract(proposal,'$.newSpendMicros') AS newSpendMicros,
    json_extract(proposal,'$.currency') AS currency, json_extract(proposal,'$.revisit') AS revisit, json_extract(proposal,'$.outside') AS outside
    FROM trivet_budget_drafts ORDER BY recorded DESC,rowid DESC`).all<Omit<Revision,'outside'> & {outside: string|null}>()
  const rows = results.map(({outside,...row}): Revision => ({...row,...(outside ? {outside:JSON.parse(outside)} : {})}))
  const records = new Map(rows.map(row => [row.id,row]))
  const superseded = new Set(rows.map(row => row.previousId))
  return rows.filter(row => !superseded.has(row.id)).map(head => {
    const chain = [head]
    let parent = head.previousId
    while (parent) {
      const previous = records.get(parent)
      if (!previous) break
      chain.push(previous)
      parent = previous.previousId
    }
    return chain
  })
}

export async function saveDraft(ctx: ToolContext, proposal: Proposal, previousId: string|null) {
  if (!ctx.idempotencyKey) throw new ToolRefusal('idempotency_key_required','Saving a budget proposal needs an idempotency_key.')
  const id = await draftId(ctx,ctx.idempotencyKey)
  const {db,actor,person} = ctx
  const recorded = new Date(ctx.now()).toISOString()
  const data = JSON.stringify(proposal)
  const uri = 'trivet://budget/' + id
  const eventId = 'trivet-budget-' + id
  const event = await retire(db,{id:eventId,type:'budget.saved',uri,actor:{kind:'agent',...actor},at:recorded})
  // The predecessor is the revision token. A unique successor prevents a
  // second editor (including a delayed approval) from branching a stale draft.
  const effect = prepareBearerWrite(ctx,`INSERT INTO trivet_budget_drafts(id,previous_id,revision,recorded,actor,actor_id,proposal)
      SELECT ?,?,coalesce(parent.revision,0)+1,?,?,?,?
      FROM (SELECT 1) LEFT JOIN trivet_budget_drafts parent ON parent.id=?
      WHERE (? IS NULL OR (parent.id IS NOT NULL AND json_extract(parent.proposal,'$.month')=?))
        AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin'))
        AND NOT EXISTS(SELECT 1 FROM agent_door_state WHERE id=1
          AND (local_paused=1 OR json_extract(envelope,'$.paused')=1))
        AND (? IS NULL OR ${runningPair})
        AND NOT EXISTS(SELECT 1 FROM trivet_budget_drafts WHERE id=? OR previous_id=?) AND`,
      id,previousId,recorded,actor.label,person.id,data,previousId,previousId,proposal.month,person.id,ctx.consent ?? null,id,previousId)
  const publish = db.prepare(`INSERT INTO agent_door_events(id,uri,event) SELECT ?,?,${event.sql}
      WHERE changes()=1
      ON CONFLICT(id) DO NOTHING`).bind(eventId,uri,event.value)
  if (ctx.approvalBatch) await ctx.approvalBatch(effect,[publish])
  else await db.batch([effect,publish])
  const saved = await loadDraft(db,id)
  if (!saved) {
    if (await db.prepare(`SELECT 1 FROM agent_door_state WHERE id=1
      AND (local_paused=1 OR json_extract(envelope,'$.paused')=1)`).first()) throw new ToolRefusal('agents_paused','Agents are paused in Trivet.')
    throw previousId
      ? new ToolRefusal('revision_conflict','The budget proposal changed or Trivet is stopped.',{next:'Respect Stop. With current access, check the original saveKey and read the latest proposal. Use its id as previousId only for a new revision.'})
      : new ToolRefusal('forbidden','Only an active Trivet owner or admin can save a budget proposal.')
  }
  if (saved.previousId !== previousId || JSON.stringify(saved.proposal) !== data) throw new ToolRefusal('idempotency_conflict','This idempotency_key already saved a different budget proposal.')
  return {id,revision:saved.revision,url:ctx.origin+'/app?budget='+id,providerWrites:0}
}
