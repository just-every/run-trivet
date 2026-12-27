import type { Report, Submission } from './model.ts'
import { applyReview } from './decision/review.ts'
import { currentComparison } from './decision/revisit.ts'
import { newId, RevisionConflict, save } from './record.ts'
import { load, reconcile } from './store.ts'
import { fieldsFrom } from './form.ts'
import { eraseEvidence } from './evidence.ts'

export type Snapshot = NonNullable<Awaited<ReturnType<typeof load>>>
export type Version = { id:string; asOf:string; recorded:string; actor:string; current:number }

export async function versions(db:D1Database, {account,month}:Submission) {
  const {results} = await db.prepare(`SELECT id, json_extract(snapshot,'$.period.asOf') AS asOf, recorded, actor, id=(${currentComparison}) AS current
    FROM trivet_decisions WHERE account=? AND month=? ORDER BY recorded, rowid`)
    .bind(account,month,account,month).all<Version>()
  return results
}

export async function saveRevision(db:D1Database, input:Submission, report:Report, person:{id:string;name:string}, from:Snapshot|'restore') {
  const replace = (supersedes:string) => {
    const id = newId()
    return save(db,input,{...report,revision:{id,supersedes}},{kind:'person',person},id)
  }
  if (from !== 'restore') return replace(from.decision.id)
  // Only Restore deliberately puts the selected snapshot in place of whatever counts now, even on a second click.
  for (let tries = 3; ; tries--) {
    const now = await db.prepare(currentComparison).bind(input.account,input.month).first<string>('id')
    if (!now) throw new RevisionConflict()
    try { return await replace(now) }
    catch (error) { if (!(error instanceof RevisionConflict) || !tries) throw error }
  }
}

/** New sales do not change where the spend came from. While its figures are the old tool's, the month stays marked as imported. */
export function keepOrigin(report:Report, previous?:Report):Report {
  const costs = ({history}:Report) => JSON.stringify(history.campaigns.map(({campaign,cost})=>[campaign,cost]))
  return previous?.imported && costs(previous)===costs(report) ? {...report,imported:previous.imported} : report
}

function review(report:Report, form:FormData) {
  return applyReview(report,{
    calls:report.campaigns.map(({campaign},index)=>({campaign,choice:String(form.get('choice'+index))})),
    reasons:String(form.get('reasons') ?? ''),
    revisit:String(form.get('revisit') ?? ''),
  })
}

// All three actions append through the same save door as an import. Never
// accept account data, actor, totals or campaign identities from an edit form.
export async function revise(request:Request, source:Snapshot, action:string) {
  const {decision:{report},input} = source
  const form = await fieldsFrom(request)
  if (action==='restore') return {input,report}
  if (action==='remove') {
    const row = Number(form.get('row'))
    if (!report.evidence.matches.some(m=>m.row===row)) throw Error('Choose an existing source row.')
    const next = eraseEvidence(input,report.history,{kind:'row',row}).submission
    return {input:next,report:keepOrigin(reconcile(next),report)}
  }
  if (action!=='decision') throw Error('Choose a revision action.')
  const updated = review(report,form)
  if (new TextEncoder().encode(JSON.stringify([updated,input])).length>1800000)
    throw Error('The revised comparison is too large. Limit the exports to the selected account and month.')
  return {input,report:updated}
}
