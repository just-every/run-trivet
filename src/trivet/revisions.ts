import { choices, type Choice, type Report, type Submission } from './model.ts'
import { load, reconcile } from './store.ts'
import { fieldsFrom } from './form.ts'
import { eraseEvidence } from './evidence.ts'

export type Snapshot = NonNullable<Awaited<ReturnType<typeof load>>>
export type Version = { id:string; asOf:string; recorded:string; actor:string }

export async function versions(db:D1Database, {account,month}:Submission) {
  const {results} = await db.prepare(`SELECT id, json_extract(snapshot,'$.period.asOf') AS asOf, recorded, actor
    FROM trivet_decisions WHERE account=? AND month=? ORDER BY recorded, rowid`)
    .bind(account,month).all<Version>()
  return results
}

function review(report:Report, form:FormData) {
  const revisit = String(form.get('revisit') ?? '')
  if (!/^\d{4}-\d\d-\d\d$/.test(revisit) || !Number.isFinite(Date.parse(revisit)) ||
      new Date(revisit).toISOString().slice(0,10)!==revisit || revisit < report.period.asOf)
    throw Error('Choose a valid revisit date on or after the sales cutoff.')
  const reasons = String(form.get('reasons') ?? '').trim()
  if (!reasons || reasons.length>3000 || reasons.includes('\0')) throw Error('Give your reasons in 3,000 characters or fewer.')
  const calls = report.campaigns.map(({campaign},index) => {
    const choice = String(form.get('choice'+index)) as Choice
    if (!choices.includes(choice)) throw Error('Choose a decision for every campaign.')
    return {campaign,choice}
  })
  const phrases = calls.map(({choice},i) => {
    const name = report.campaigns[i].name || calls[i].campaign
    if (choice==='Collect better data') return 'Collect better data on '+name
    if (choice==='Bounded experiment') return 'Propose a bounded experiment for '+name
    return choice+' '+name
  })
  const recommendation = phrases.length <= 3 ? phrases.join('. ')+'.' :
    choices.map(choice => [choice,calls.filter(call=>call.choice===choice).length] as const)
      .filter(([,count])=>count).map(([name,count])=>name+' ('+count+')').join(' · ')
  return {...report,revisit,recommendation,review:{calls,reasons}}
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
    return {input:next,report:reconcile(next)}
  }
  if (action!=='decision') throw Error('Choose a revision action.')
  const updated = review(report,form)
  if (new TextEncoder().encode(JSON.stringify([updated,input])).length>1800000)
    throw Error('The revised comparison is too large. Limit the exports to the selected account and month.')
  return {input,report:updated}
}
