import type { Period, Report, Submission } from '../model.ts'
import { campaignsWithPendingReceipts } from '../evidence/reconcile.ts'
import { readSaved } from '../evidence/source.ts'
import { ToolRefusal } from '../../modules/agent-door/index.ts'
import { cohortDates } from './reasons.ts'
import { coverage } from './coverage.ts'

const uri = (id:string) => 'trivet://decision/'+id

/** A comparison that no later one names as the one it replaces. Up to 0.1.40 the page did not name it when a person saved an
 * imported month again. The mark of the import without a name shows such a copy, and it replaces what was there before. */
export const unreplaced = `id NOT IN (SELECT json_extract(snapshot,'$.revision.supersedes') FROM trivet_decisions
      WHERE json_extract(snapshot,'$.revision.id')=id AND json_extract(snapshot,'$.revision.supersedes') IS NOT NULL
    UNION ALL SELECT before.id FROM trivet_decisions before JOIN (SELECT account,month,max(rowid) AS position FROM trivet_decisions
      WHERE json_extract(snapshot,'$.imported.id') IS NOT NULL AND json_extract(snapshot,'$.revision.id') IS NOT id GROUP BY account,month) copy
      ON copy.account=before.account AND copy.month=before.month AND copy.position>before.rowid)`

// Independent comparisons can stand alongside one another. The page opens the newest one for this account and month.
export const currentComparison = `SELECT id FROM trivet_decisions WHERE account=? AND month=? AND ${unreplaced}
  ORDER BY recorded DESC,rowid DESC LIMIT 1`

// Filter across the archive before paging. A successor on a different page
// still retires its parent. A restored copy cannot retire the parent again.
export async function revisitPage(db:D1Database, asOf:string, status?:string, cursor?:string) {
  const rows = await db.prepare(`WITH heads AS (
    SELECT id,recorded,rowid AS position,
      json_extract(snapshot,'$.period') AS period,
      json_extract(snapshot,'$.review.calls') AS calls,
      json_extract(snapshot,'$.imported.source') AS imported,
      CASE WHEN json_type(snapshot,'$.review.calls')='array' THEN json_extract(snapshot,'$.revisit') END AS revisit,
      CASE WHEN json_extract(snapshot,'$.revision.id')=id THEN json_extract(snapshot,'$.revision.supersedes') END AS supersedes
    FROM trivet_decisions
    WHERE ${unreplaced}
    AND (? IS NULL OR (recorded,rowid)<(SELECT recorded,rowid FROM trivet_decisions WHERE id=?))
  ), dated AS (
    SELECT *, CASE WHEN revisit IS NULL THEN iif(imported IS NULL,'missing','imported') WHEN revisit<=? THEN 'due' ELSE 'upcoming' END AS status FROM heads
  ) SELECT id,recorded,period,calls,imported,revisit,supersedes,status FROM dated WHERE ? IS NULL OR status=?
    ORDER BY recorded DESC,position DESC LIMIT 11`)
    .bind(cursor ?? null,cursor ?? null,asOf,status ?? null,status ?? null)
    .all<{id:string;recorded:string;period:string;calls:string|null;imported:string|null;revisit:string|null;supersedes:string|null;status:string}>()
  const decisions = rows.results.slice(0,10).map(({period,calls,imported,...row})=>({
    ...row,...(imported ? {imported} : {}),uri:uri(row.id),period:JSON.parse(period) as Period,
    calls:calls ? JSON.parse(calls) as NonNullable<Report['review']>['calls'] : [],
  }))
  return {asOf,status:status ?? null,decisions,nextCursor:rows.results.length>10 ? 'reviews:'+decisions.at(-1)!.id : null}
}

// Charge the same sensitive measure as reading the underlying decision
// resources. Only counts and the explicit link are needed before admission.
export async function detailMeasure(db:D1Database,id:string,compareTo?:string) {
  const row = await db.prepare(`WITH target AS (
    SELECT id,coalesce(?,CASE WHEN json_extract(snapshot,'$.revision.id')=id
      THEN json_extract(snapshot,'$.revision.supersedes') END) AS baseline
    FROM trivet_decisions WHERE id=?
  ) SELECT sum(1+json_array_length(d.snapshot,'$.evidence.matches')) AS measure
    FROM target JOIN trivet_decisions d ON d.id IN (target.id,target.baseline)
    HAVING count(*)=1+(target.baseline IS NOT NULL)`).bind(compareTo ?? null,id).first<{measure:number}>()
  if (!row) throw new ToolRefusal('invalid_arguments','Unknown decision ID.')
  return row.measure
}

async function snapshot(db:D1Database,id:string) {
  const row = await db.prepare(`SELECT recorded,snapshot,sources,
    (SELECT id FROM trivet_decisions WHERE json_extract(snapshot,'$.revision.id')=id
      AND json_extract(snapshot,'$.revision.supersedes')=?) AS supersededBy
    FROM trivet_decisions WHERE id=?`).bind(id,id).first<{recorded:string;snapshot:string;sources:string;supersededBy:string|null}>()
  if (!row) throw new ToolRefusal('invalid_arguments','Unknown decision ID.')
  let saved:Submission | undefined
  const input = () => saved ??= JSON.parse(row.sources) as Submission
  const report = readSaved(row.snapshot,input)
  const {period,review,history,evidence,revision,imported} = report
  const data = coverage(period.currency,history,evidence)
  const pending = campaignsWithPendingReceipts(report,input)
  // A receipt with an unknown ad could belong to any campaign.
  const available = data.completeCash && !evidence.noPayments && !pending.has(null)
  // Keep counted money visible even when another receipt makes the change uncertain.
  const cash = (campaign:string|null,net:number) => evidence.noPayments || (net===0 && pending.has(campaign)) ? null : net
  const calls = new Map(review?.calls.map(c=>[c.campaign,c.choice]))
  // The report's zero defaults are useful for totals, but are not
  // observations for an unlinked campaign.
  const campaigns = report.campaigns.map(c=>({
    campaign:c.campaign,choice:calls.get(c.campaign) ?? null,grain:c.grain,missingDays:c.grain==='daily' ? c.missingDays : [],
    spendMicros:c.cost,qualified:data.attributed.has(c.campaign) ? c.qualified : null,
    matchedNetMicros:data.attributed.get(c.campaign)?.currency===period.currency ? cash(c.campaign,c.net) : null,
  }))
  const outcomes = (rows:typeof data.unresolved,campaign:string|null)=>rows.map(({currency,totals})=>({
    currency,qualified:totals.qualified,netMicros:cash(campaign,totals.net),
  }))
  const unresolved = outcomes(data.unresolved,null), cameWithoutAd = outcomes(data.noAd,'none')
  const {completeOn,immature} = cohortDates(period)
  const summary = {
    id,uri:uri(id),recorded:row.recorded,...(imported ? {imported} : {}),supersedes:revision?.id===id ? revision.supersedes : null,
    supersededBy:row.supersededBy,period,revisit:review ? report.revisit : null,campaigns,unresolved,cameWithoutAd,
    varianceMicros:history.variance,incompleteSpend:!!history.incompleteSpend,
    withheldQualified:evidence.withheldQualified?.length ?? 0,completeCash:available && !pending.size,...(evidence.noPayments ? {noPayments:true} : {}),
    exceptions:evidence.exceptions?.length ?? 0,findings:evidence.findings.length,
    completeOn,immature,evidenceRows:new Set(evidence.matches.map(m=>m.row)).size,
  }
  return {summary,canCompareCash:(campaign:string|null)=>available && !pending.has(campaign)}
}

// Both operands can be safe integer micros while their difference is not.
function difference(now:number|null,then:number|null) {
  if (now===null || then===null) return null
  const change = BigInt(now)-BigInt(then)
  return Number.isSafeInteger(Number(change)) ? Number(change) : change.toString()
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>
function changes(earlier:Snapshot,later:Snapshot) {
  const before = earlier.summary, after = later.summary
  const scope = ['account','month','timeZone','currency','qualification','windowDays'] as const
  const incompatible = scope.filter(field=>before.period[field]!==after.period[field])
  if (incompatible.length) return {incompatible,campaigns:null,unresolved:null}
  const spend = !before.incompleteSpend && !after.incompleteSpend
  const mature = !before.immature && !after.immature
  // A billing file can establish a change in cash even when neither file counted leads.
  const leads = mature && !before.withheldQualified && !after.withheldQualified &&
    [before,after].every(s=>[...s.campaigns,...s.unresolved,...s.cameWithoutAd].some(row=>row.qualified!==null))
  const cash = (campaign:string|null)=>mature && earlier.canCompareCash(campaign) && later.canCompareCash(campaign) &&
    [before,after].every(s=>s.unresolved.length || s.cameWithoutAd.length || s.campaigns.some(c=>c.matchedNetMicros!==null))
  const previous = new Map(before.campaigns.map(c=>[c.campaign,c]))
  const current = new Map(after.campaigns.map(c=>[c.campaign,c]))
  const campaigns = Array.from(new Set([...previous.keys(),...current.keys()]),campaign=>{
    const a = previous.get(campaign), b = current.get(campaign)
    if (!a || !b) return {campaign,status:a ? 'absent_after' : 'absent_before'}
    const sameDates = a.grain===b.grain && (a.grain==='monthly' || a.missingDays.join()===b.missingDays.join())
    const completeDates = !a.missingDays.length && !b.missingDays.length
    const comparable = sameDates && completeDates
    return {campaign,status:comparable ? 'compared' : 'incompatible_coverage',sameDates,completeDates,
      spendMicros:spend && comparable ? difference(b.spendMicros,a.spendMicros) : null,
      qualified:comparable && leads ? difference(b.qualified,a.qualified) : null,
      matchedNetMicros:comparable && cash(campaign) ? difference(b.matchedNetMicros,a.matchedNetMicros) : null}
  })
  const currencies = new Set([...before.unresolved,...after.unresolved].map(u=>u.currency))
  const unresolved = Array.from(currencies,currency=>{
    const a = before.unresolved.find(u=>u.currency===currency)
    const b = after.unresolved.find(u=>u.currency===currency)
    return {currency,qualified:leads ? difference(b ? b.qualified : 0,a ? a.qualified : 0) : null,
      netMicros:cash(null) ? difference(b ? b.netMicros : 0,a ? a.netMicros : 0) : null}
  })
  return {incompatible,campaigns,unresolved,
    withheldQualified:after.withheldQualified-before.withheldQualified,
    exceptions:after.exceptions-before.exceptions,findings:after.findings-before.findings}
}

export async function revisitDetail(db:D1Database,id:string,compareTo?:string) {
  const after = await snapshot(db,id)
  const baseline = compareTo ?? after.summary.supersedes
  const before = baseline ? await snapshot(db,baseline) : null
  return {after:after.summary,before:before?.summary ?? null,changes:before ? changes(before,after) : null}
}
