import { runningPair } from '../../modules/agent-door/pairing.ts'
import { defineTool, prepareBearerWrite, ToolRefusal, type JsonSchemaObject, type ToolContext } from '../../modules/agent-door/index.ts'
import { retire } from '../../modules/agent-door/retired-refs.ts'
import { quote } from '../adbuy/review.ts'
import { facts, invalid, permit } from '../authority.ts'
import { credited } from '../credited.ts'
import { readSaved } from '../decision.ts'
import { stagesOf } from '../evidence/source.ts'
import { deletedNotice, deletedRows } from '../people.ts'
import { completeSum, type Imported, type Submission } from '../model.ts'
import { staging } from '../staged.ts'
import { inPages, reconcile } from '../store.ts'
import { amount, beside, figures, receivedSoFar, reportFigures } from './figures.ts'
import { later, readOtherwise, same } from './same.ts'
import { fileLimit, lineOf, mostMonths, yearOf, type Month } from './year.ts'

const text = {type:'string',minLength:1,maxLength:300}
const csv = {type:'string',minLength:1}
const importId = {type:'string',pattern:'^[a-f0-9]{64}$'}
const files = {
  account:text,currency:text,timeZone:{...text,description:'The time zone of the ad account, such as America/Chicago.'},
  extracted:{...text,description:'The day the ad files were downloaded, YYYY-MM-DD. Months that were not over by then are left out and listed.'},
  asOf:{...text,description:'The day the sales records were taken, YYYY-MM-DD, on or after extracted.'},
  qualification:{...text,description:'What makes an inquiry qualified, with a version.'},windowDays:{type:'integer',minimum:1,maximum:3650,description:'An inquiry counts as qualified when its Qualified date is at most this many days after its Interaction date. Orders and payments have no such limit. It also says which inquiry counts for a customer who wrote twice, the first that fits, and until when a month is called not finished. If the owner has no rule, take a number that the slowest inquiry in the sheet fits in, such as 90, and tell the owner.'},
  source:{...text,maxLength:200,description:'Where the files come from, such as "Google Ads, downloaded by the agency" or "Meta Ads Manager".'},
  notes:{type:'string',minLength:1,maxLength:1000,description:'What a later reader must know about the old figures, such as conversions counted twice. Shown beside every month.'},
  accountCsv:{...csv,description:`The ad account’s own report by month: Google Ads with Month and Cost, or Meta Ads Manager with Reporting starts, Reporting ends and Amount spent. Up to ${mostMonths} months.`},
  historyCsv:{...csv,description:`Campaign report as downloaded in .csv. Google Ads: Campaign ID, Campaign, Month or Day, Cost, Clicks, Impr. and Conversions. Title and total rows can stay. Meta Ads Manager, broken down by month or day: Campaign ID, Campaign name, Reporting starts, Reporting ends, Amount spent, Link clicks, Impressions and Results. The three files together can hold ${fileLimit.toLocaleString('en-US')} characters, or about 1,700,000 if a person must approve the import.`},
  evidenceCsv:{...csv,description:'Inquiries, jobs and money received for the whole time, in the same columns as trivet.decision.compare. Put your Account ID on every row, also when nobody knows the ad: without it the money is withheld. Leave Campaign ID blank if the ad is unknown, write none if somebody asked and no ad brought the customer, and leave a date blank if nobody knows it. Leave out names, phone numbers and any other column, because Trivet keeps every column you send.'},
}
const schema = {type:'object',properties:files,additionalProperties:false,required:Object.keys(files).filter(key => key !== 'notes')} satisfies JsonSchemaObject
const shared = {classes:['sensitive' as const],clauses:['ADS-HISTORY-001','ADS-EVIDENCE-001','ADS-AGENT-001'],outputSchema:{type:'object'},untrusted:true}

type Year = ReturnType<typeof yearOf>
// The door asks for the size, the summary and the result of one call. Two years of files are worked out once for all three.
const worked = new WeakMap<Record<string,unknown>,Year>()
function read(args: Record<string,unknown>, ctx: ToolContext) {
  permit(ctx.person)
  try {
    const year = worked.get(args) ?? yearOf(args)
    worked.set(args,year)
    return year
  } catch (error) { throw invalid(error) }
}
const measure = (year: Year) => facts(year.months.reduce((sum,{records}) => sum+records+1,0))
const hex = async (value: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))),
  n => n.toString(16).padStart(2,'0')).join('')

type Status = 'new'|'saved'|'already_saved'|'differs'|'updated'
type Saved = {id: string; month: string; imported: string|null; untouched: number; size: number}
type Was = Pick<Month['line'],'spendMicros'|'qualified'|'won'|'noPayments'|'pendingReceipts'|'received'> & {campaignsMissing?: string[]}
type Held = {status: Status; saved?: {id: string; imported: string|null}; canUpdate?: boolean; /** What somebody did with it here. */ decided?: 'decided on it'|'revised it by hand'; /** The day of the saved sales, if these files are older. */ savedAsOf?: string; /** Only its time to become a qualified lead has ended. */ finished?: true; was?: Was; supersedes?: string; figures?: string[]}
type Kept = {snapshot: string; sources: string}
function savedReport({snapshot,sources}: Kept) {
  const input = JSON.parse(sources) as Submission
  return {report:readSaved(snapshot,() => input),evidenceCsv:input.evidenceCsv}
}

/** Nobody has worked on this imported month: its other versions are earlier imports, each brought up to date by the next. */
const untouched = `json_extract(snapshot,'$.imported.id') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM trivet_decisions other
  WHERE other.account=trivet_decisions.account AND other.month=trivet_decisions.month AND other.id<>trivet_decisions.id
    AND (json_extract(other.snapshot,'$.imported.id') IS NULL OR json_extract(other.snapshot,'$.imported.id')=json_extract(trivet_decisions.snapshot,'$.imported.id')
      OR (other.recorded,other.rowid)>(trivet_decisions.recorded,trivet_decisions.rowid)))`

/** What Trivet already holds for these months, and for one that differs what it says now. */
async function held(db: D1Database, year: Year) {
  const {results} = await db.prepare(`SELECT id,month,json_extract(snapshot,'$.imported.id') AS imported,${untouched} AS untouched,length(snapshot)+length(sources) AS size FROM trivet_decisions
    WHERE account=? AND month IN (SELECT value FROM json_each(?)) ORDER BY recorded DESC,rowid DESC`)
    .bind(year.account,JSON.stringify(year.months.map(row => row.month))).all<Saved>()
  const matches = new Set<string>(), finished = new Set<string>()
  // Read the saved files a few months at a time, because all of them together can be larger than the ones sent.
  const pages = async (rows: Saved[], use: (saved: Saved, page: Kept) => void) => {
    for (const some of inPages(rows)) {
      const ids = new Map(some.map(saved => [saved.id,saved])), page = await db.prepare(`SELECT id,snapshot,sources FROM trivet_decisions WHERE id IN (SELECT value FROM json_each(?))`)
        .bind(JSON.stringify([...ids.keys()])).all<Kept & {id: string}>()
      for (const row of page.results) use(ids.get(row.id)!,row)
    }
  }
  for (const {month,input} of year.months) {
    const versions = results.filter(saved => saved.month === month), sent = versions.length ? input() : null
    await pages(versions,(saved,{snapshot,sources}) => {
      const kept = JSON.parse(sources) as Submission
      if (!same(kept,sent!) || saved.untouched && sent!.asOf >= kept.asOf && readOtherwise(kept,readSaved(snapshot,() => kept))) return
      const now = later(kept,sent!)
      // A month that is over gets one last version that says so. One that somebody decided on keeps theirs until a figure changes.
      if (!now.figures && now.finished && saved.untouched) finished.add(saved.id)
      else if (!now.figures) matches.add(saved.id)
    })
  }
  const found = new Map(year.months.map(row => {
    const rows = results.filter(saved => saved.month === row.month), last = rows[0]
    // Figures that went back to an earlier import are a change again.
    // A month somebody worked on is measured by what they did and by the import they did it on. Earlier imports were replaced before.
    const by = rows.findIndex((saved,i) => saved.imported && !rows.slice(i+1).some(older => older.imported === saved.imported))
    const match = last?.untouched ? matches.has(last.id) ? last : undefined : rows.slice(0,by < 0 ? undefined : by+1).some(saved => matches.has(saved.id)) ? last : undefined
    return [row.month,{status:match ? 'already_saved' : last ? 'differs' : 'new',saved:match ?? last} as Held]
  }))
  await pages(results.filter(saved => found.get(saved.month)!.status === 'differs' && found.get(saved.month)!.saved!.id === saved.id),(saved,kept) => {
    const {report,evidenceCsv} = savedReport(kept), {spendMicros,qualified,won,noPayments,pendingReceipts,received} = lineOf(report), now = new Set(year.months.find(row => row.month === saved.month)!.campaigns)
    const campaignsMissing = report.campaigns.map(c => c.campaign).filter(id => !now.has(id)), {asOf} = report.period, older = year.asOf < asOf
    Object.assign(found.get(saved.month)!,{canUpdate:Boolean(saved.untouched) && !campaignsMissing.length && !older,...(older ? {savedAsOf:asOf} : {}),...(saved.untouched ? {} : {decided:report.review ? 'decided on it' : 'revised it by hand'}),...(finished.has(saved.id) ? {finished:true} : {}),figures:reportFigures(report,evidenceCsv),
      was:{spendMicros,qualified,won,...(noPayments ? {noPayments} : {}),...(pendingReceipts ? {pendingReceipts} : {}),received,...(campaignsMissing.length ? {campaignsMissing} : {})}})
  })
  return found
}

/** An answer is stored for a repeated call, and 2 MB is the most the database takes. A large sheet can name more rows than fit,
 * so the answer names the first ones and says how many more there are. */
const first = (rows: number[], most: number) => ({rows:rows.slice(0,most),...(rows.length > most ? {moreRows:rows.length-most} : {})})
function named(withheld: Month['line']['withheld']) {
  let left = 2000
  const shown = withheld.slice(0,200).map(({rows,...item}) => { const some = first(rows,left); left -= some.rows.length; return {...item,...some} })
  return {withheld:shown,...(withheld.length > shown.length ? {moreWithheld:withheld.length-shown.length} : {})}
}

const deletedPeople = (rows: number[]) => rows.length ? {deletedPeople:{...first(rows,5000),next:deletedNotice(rows)+'. An import brings them back. Take these rows out of the sheet first.'}} : {}

/** The same sheet comes again every week. An update must not undo a deletion on the way, so nobody is asked for a yes to one. */
function keepDeleted(args: Record<string,unknown>, rows: number[]) {
  if (args.update === true && rows.length) throw new ToolRefusal('person_deleted',deletedNotice(rows)+'. Nothing was saved, because an update would bring them back. Take these rows out of the sheet and send the files again.',{field:'evidenceCsv'})
}

const decidedNext = 'Somebody has decided on these months or revised them by hand, so they keep the figures of that day and the newer ones in this answer are not saved. Tell the owner both: was holds the saved figures. To bring a month up to date, send its campaign rows and the sales rows of the customers who wrote in it, without the rows in leftOut.noInquiryDate, to trivet.decision.record, with a complete review whose supersedes is the id shown here.'
function answer(year: Year, held: Map<string,Held>) {
  const months = year.months.map(row => {
    const {status,saved,figures:_page,...more} = held.get(row.month)!
    return {...row.line,...named(row.line.withheld),status,...(saved ? {id:saved.id,importId:saved.imported} : {}),...more}
  })
  const decided = months.flatMap(row => row.decided ? [row.month] : []), newer = months.flatMap(row => row.savedAsOf ? [row.month] : [])
  const total = (key: 'spendMicros'|'accountMicros'|'differenceMicros'|'qualified'|'won') => completeSum(months.map(row => row[key]))
  const {received,pending} = receivedSoFar(year.months)
  return {
    account:year.account,currency:year.currency,months,
    totals:{months:months.length,spendMicros:total('spendMicros'),accountMicros:total('accountMicros'),differenceMicros:total('differenceMicros'),
      qualified:total('qualified'),won:total('won'),
      ...(pending ? {pendingReceipts:true} : {}),
      receivedMicros:received.get(year.currency) ?? (pending ? null : 0)},
    ...(months.some(row => row.reportedConversions) ? {reportedConversionsNote:credited} : {}),
    leftOut:{months:year.left,noInquiryDate:{...first(year.undated.rows,5000),received:year.undated.received}},
    ...(year.look.length ? {rowsToCheck:year.look.map(({rows,says}) => ({says,...first(rows,1000)}))} : {}),
    ...(decided.length ? {decidedMonths:{months:decided,next:decidedNext}} : {}),
    ...(newer.length ? {newerMonths:{months:newer,next:'Trivet holds these months with the sales of a later day, see savedAsOf, so older files do not replace them. Check asOf, or make the sales file again.'}} : {}),providerWrites:0,
  }
}

export const historyPreview = defineTool({
  ...shared,name:'trivet.history.preview',scope:'decisions:read',readOnly:true,title:'Preview past months from another tool',
  description:'Check up to 24 closed months of Google Ads or Meta Ads Manager files and sales at once, without saving. Returns one line a month to set beside the old tool’s totals, the rows it could not use by their row number in your file, and what it left out: months that are not over, and inquiries nobody dated, which count in no month. A list of thousands is cut: moreRows and moreWithheld say how many it leaves out, and the totals still count them all. reportedConversions is the network’s own count, what it credits to its ads and not what the ads caused. Google can count one web form twice, so say it in notes. Meta’s Results can be leads for one campaign and link clicks for another, so they are null for a month with several campaigns. trivet.decision.list shows them per campaign after the import. When pendingReceipts is true, a receipt ID lacks a valid payment date or a usable amount in its native currency. Give only what was counted so far. A null amount is unknown. status is new, already_saved or differs. For differs, was holds the saved figures, and canUpdate says whether trivet.history.import with update can bring the month up to date, for example after a late payment. Then send the same arguments to trivet.history.import. Guide: docs/move-in.md.',
  inputSchema:schema,
  classify(args,ctx) { return measure(read(args,ctx)) },
  async run(args,ctx) {
    const year = read(args,ctx)
    return {result:{...answer(year,await held(ctx.db,year)),...deletedPeople(await deletedRows(ctx.db,String(args.evidenceCsv)))}}
  },
})

const running = `NOT EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND (local_paused=1 OR json_extract(envelope,'$.paused')=1))
  AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin')) AND (? IS NULL OR ${runningPair})`
async function refuse(db: D1Database, code: string, message: string): Promise<never> {
  if (await db.prepare(`SELECT 1 FROM agent_door_state WHERE id=1 AND (local_paused=1 OR json_extract(envelope,'$.paused')=1)`).first())
    throw new ToolRefusal('agents_paused','Agents are paused in Trivet.')
  throw new ToolRefusal(code,message)
}
const commit = async (ctx: ToolContext, effect: D1PreparedStatement, rest: D1PreparedStatement[]) =>
  void (ctx.approvalBatch ? await ctx.approvalBatch(effect,rest) : await ctx.db.batch([effect,...rest]))

/** All these months or none, from the rows staged for them. Each statement runs only if the one before it wrote its row. An updated month names the version it replaces. */
async function save(ctx: ToolContext, year: Year, rows: Month[], replaced: Map<string,string>) {
  const {db,actor,person} = ctx, recorded = new Date(ctx.now()).toISOString()
  const key = ['trivet.history.import',person.id,ctx.agent.id,ctx.idempotencyKey], id = await hex(key)
  const columns = `INSERT INTO trivet_decisions(id,recorded,actor,account,month,snapshot,sources,actor_id)
    SELECT id,?,?,?,month,snapshot,sources,? FROM trivet_staged WHERE job=? AND id=? AND`
  const imported = JSON.stringify({id,...year.imported} satisfies Imported)
  const saved = await Promise.all(rows.map(async ({month,input}) => ({month,input,id:await hex([...key,month])})))
  const values = (row: {id: string}) => [recorded,actor.label,year.account,person.id,id,row.id]
  const [first,...others] = saved
  const events = await Promise.all(saved.map(async row => {
    const uri = 'trivet://decision/'+row.id, eventId = 'trivet-record-'+row.id
    const event = await retire(db,{id:eventId,type:'decision.recorded',uri,actor:{kind:'agent',...actor},at:recorded,decision:row.id})
    return db.prepare(`INSERT INTO agent_door_events(id,uri,event) SELECT ?,?,${event.sql} WHERE changes()=1 ON CONFLICT(id) DO NOTHING`).bind(eventId,uri,event.value)
  }))
  await staging(db,id,ctx.now(),async stage => {
    for (const {month,input:files,id:own} of saved) {
      const input = files(), report = JSON.stringify(reconcile(input)), supersedes = replaced.get(month)
      await stage({id:own,month,sources:JSON.stringify(input),
        snapshot:`${report.slice(0,-1)}${supersedes ? `,"revision":${JSON.stringify({id:own,supersedes})}` : ''},"imported":${imported}}`})
    }
    await commit(ctx,prepareBearerWrite(ctx,`${columns} NOT EXISTS(SELECT 1 FROM trivet_decisions
        WHERE account=? AND month IN (SELECT value FROM json_each(?)))
        AND ?=(SELECT count(*) FROM trivet_decisions WHERE id IN (SELECT value FROM json_each(?)) AND ${untouched})
        AND ?=(SELECT count(*) FROM trivet_staged WHERE job=?) AND ${running} AND`,
      ...values(first),year.account,JSON.stringify(rows.map(row => row.month).filter(month => !replaced.has(month))),
      replaced.size,JSON.stringify([...replaced.values()]),saved.length,id,person.id,ctx.consent ?? null),
    [...others.map(row => db.prepare(`${columns} changes()=1`).bind(...values(row))),...events])
  })
  const {results} = await db.prepare('SELECT id FROM trivet_decisions WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(saved.map(row => row.id))).all()
  if (results.length !== saved.length) await refuse(db,'months_changed','Nothing was imported, because one of these months was saved by someone else meanwhile. Preview the same files again.')
  return new Map(saved.map(row => [row.month,{status:replaced.has(row.month) ? 'updated' : 'saved',saved:{id:row.id,imported:id}} as Held]))
}

// A month that someone has decided on or revised since is theirs, so it stays with every version of it.
// Taking back an update leaves the version it replaced.
const mine = `json_extract(snapshot,'$.imported.id')=? AND ${untouched}`
async function importMonths(db: D1Database, id: string) {
  const {results} = await db.prepare(`SELECT month,account,max(removable) AS removable,max(removable AND supersedes IS NOT NULL) AS earlier
    FROM (SELECT month,account,${mine} AS removable,json_extract(snapshot,'$.revision.supersedes') AS supersedes FROM trivet_decisions
      WHERE json_extract(snapshot,'$.imported.id')=?) GROUP BY month,account ORDER BY month`).bind(id,id).all<{month: string; account: string; removable: number; earlier: number}>()
  return results
}
/** What the page of an undo shows: the figures of each month that goes, and those that count again. */
async function goes(db: D1Database, id: string) {
  const {results} = await db.prepare(`SELECT id,month,json_extract(snapshot,'$.revision.supersedes') AS supersedes FROM trivet_decisions WHERE ${mine} ORDER BY month`)
    .bind(id).all<{id: string; month: string; supersedes: string|null}>()
  const read = async (decision: string) => {
    const row = await db.prepare('SELECT snapshot,sources FROM trivet_decisions WHERE id=?').bind(decision).first<Kept>()
    if (!row) return null
    const {report,evidenceCsv} = savedReport(row)
    return reportFigures(report,evidenceCsv)
  }
  const pages: string[] = []
  for (const {id:gone,month,supersedes} of results) {
    const now = await read(gone), before = supersedes ? await read(supersedes) : null
    if (now) pages.push(before ? beside(`${month} goes back to the version before.`,now,before)
      : [`${month} is removed. No earlier version counts.`,'',...now].join('\n'))
  }
  return pages
}
async function undo(ctx: ToolContext, id: string) {
  const months = await importMonths(ctx.db,id), {db} = ctx
  if (!months.length) throw new ToolRefusal('invalid_arguments','No import has this ID. trivet.history.preview with the same files shows the importId of each saved month.',{field:'undo'})
  if (months.some(row => row.removable)) await commit(ctx,
    prepareBearerWrite(ctx,`DELETE FROM trivet_decisions WHERE rowid=(SELECT min(rowid) FROM trivet_decisions WHERE ${mine}) AND ${running} AND`,
      id,ctx.person.id,ctx.consent ?? null),
    [db.prepare(`DELETE FROM trivet_decisions WHERE changes()=1 AND ${mine}`).bind(id)])
  if (await db.prepare(`SELECT 1 FROM trivet_decisions WHERE ${mine}`).bind(id).first())
    await refuse(db,'forbidden','Nothing was removed. Only an active Trivet owner or admin can undo an import.')
  // Someone can revise a month between the two reads, so what is still there decides, not what was expected.
  const kept = (await importMonths(db,id)).map(row => row.month)
  return {undone:id,removed:months.map(row => row.month).filter(month => !kept.includes(month)),kept,providerWrites:0}
}

export const historyImport = defineTool({
  ...shared,name:'trivet.history.import',scope:'decisions:write',readOnly:false,classes:['sensitive','destructive'],title:'Import past months from another tool',
  // The owner can turn imports off. Taking one back stays possible.
  imports:args => typeof args.undo !== 'string',
  description:'Save what trivet.history.preview showed, with the same arguments. Each new closed month becomes its own comparison, marked imported with its source, all of them or none. A month that already has a comparison is left as it is, so the same files change nothing the second time. When a payment or order comes in late, send the newer files with update true: each month that differs and has canUpdate gets a new version, and the old one stays readable. A month someone has decided on is left as it is. Replace that one with trivet.decision.record. Send undo with an importId alone to remove that import. It keeps any month someone has decided on or revised since, and the months an update replaced count again. No ad changes.',
  inputSchema:{type:'object',properties:{...files,update:{type:'boolean',description:'Also bring months up to date that an earlier import saved and nobody has worked on since.'},undo:importId},additionalProperties:false},
  async classify(args,ctx) {
    permit(ctx.person)
    if (typeof args.undo !== 'string') return measure(read(args,ctx))
    if (Object.keys(args).length !== 1) throw new ToolRefusal('invalid_arguments','Send undo alone.',{field:'undo'})
    // Repeating a finished undo finds nothing left, and must still reach its saved answer.
    return [{class:'destructive',facts:{measure:Math.max(1,(await importMonths(ctx.db,args.undo)).filter(row => row.removable).length)}}]
  },
  async summary(args,ctx) {
    if (typeof args.undo === 'string') {
      const months = await importMonths(ctx.db,args.undo), gone = months.filter(row => row.removable)
      const named = (rows: typeof months) => rows.length ? ': '+rows.map(row => row.month).join(', ') : ''
      return {target:{id:args.undo,name:months.length ? 'Ad account '+months[0].account : 'Imported months'},items:[`Remove ${gone.length} imported months${named(gone)}`,
        ...gone.some(row => row.earlier) ? ['The version before counts again'+named(gone.filter(row => row.earlier))] : [],
        ...gone.length < months.length ? [`Keep ${months.length-gone.length} that somebody has worked on or a newer import has replaced${named(months.filter(row => !row.removable))}`] : [],
        ...await goes(ctx.db,args.undo)]}
    }
    const year = read(args,ctx), {months,imported,left} = year, input = months[0].input(), {rows,received} = imported.undated, deleted = await deletedRows(ctx.db,String(args.evidenceCsv))
    keepDeleted(args,deleted)
    // Whoever says yes sees what is saved and nothing else: the new months, and each month that gets a new version before and after.
    const now = await held(ctx.db,year), stages = stagesOf(input.evidenceCsv), named = (rows: Month[]) => rows.map(row => row.month).join(', ')
    const updated = months.filter(({month}) => args.update === true && now.get(month)!.canUpdate)
    const saved = months.filter(row => now.get(row.month)!.status === 'new' || updated.includes(row)), stay = months.filter(row => !saved.includes(row))
    const decided = args.update === true ? stay.filter(({month}) => now.get(month)!.decided) : []
    const kept = new Set(saved.flatMap(row => [...row.sheet])), back = deleted.filter(row => kept.has(row))
    // The currency is the file's own text. Only a code can be written as money.
    const paid = (sums: typeof received) => sums.map(({currency,micros}) => micros === null || !/^[A-Z]{3}$/.test(currency ?? '')
      ? ', with an amount or currency nobody could read' : `, with ${amount(micros,currency!)}`).join('')
    const newer = updated.map(row => beside(`New version of ${row.month}. ${now.get(row.month)!.finished ? 'The figures are the same, and nobody who first wrote in it can still become a qualified lead. ' : ''}The older version stays readable.`,now.get(row.month)!.figures!,figures([row],year.currency,stages)))
    return {target:{name:'Ad account '+year.account},items:[
      ...(saved.length ? [`Save ${saved.length} past month${saved.length > 1 ? 's' : ''}: ${named(saved)}`,...figures(saved,year.currency,stages)] : ['Nothing to save. Trivet already has a comparison of every month in these files.']),
      ...(stay.length ? ['Not saved, because a comparison is already there: '+named(stay)] : []),
      ...decided.map(row => beside(`${row.month} has newer figures in these files. It is not updated, because somebody has ${now.get(row.month)!.decided}.`,now.get(row.month)!.figures!,figures([row],year.currency,stages))),
      ...(rows ? [`Sales rows without an inquiry date, in no month: ${rows}`+paid(received)] : []),
      ...(left.length ? ['Left out: '+left.map(row => row.month+paid(row.received ?? [])).join(', ')] : []),'From '+quote(imported.source),
      ...(imported.notes ? ['Notes: '+quote(imported.notes)] : []),`Ads files of ${input.extracted}, sales records of ${input.asOf}, ${quote(input.timeZone)}`,
      `Qualified within ${input.windowDays} days: ${quote(input.qualification)}`,...newer,...(back.length ? [deletedNotice(back)+' and '+(back.length > 1 ? 'bring' : 'brings')+' them back'] : []),'Past figures only. No ads change.']}
  },
  async run(args,ctx) {
    permit(ctx.person)
    if (typeof args.undo === 'string') return {result:await undo(ctx,args.undo)}
    if (!ctx.idempotencyKey) throw new ToolRefusal('idempotency_key_required','Importing past months needs an idempotency_key.')
    const year = read(args,ctx), found = await held(ctx.db,year), back = await deletedRows(ctx.db,String(args.evidenceCsv))
    keepDeleted(args,back)
    const replaced = new Map(args.update === true ? [...found].flatMap(([month,{canUpdate,saved}]) => canUpdate ? [[month,saved!.id] as const] : []) : [])
    const fresh = year.months.filter(row => found.get(row.month)!.status === 'new' || replaced.has(row.month))
    const written = fresh.length ? await save(ctx,year,fresh,replaced) : new Map<string,Held>()
    for (const [month,id] of replaced) Object.assign(written.get(month)!,{supersedes:id,was:found.get(month)!.was,...(found.get(month)!.finished ? {finished:true} : {})})
    return {result:{...(fresh.length ? {importId:[...written.values()][0].saved!.imported} : args.notes ? {notesNotSaved:[...found.values()].some(({canUpdate}) => canUpdate) ? 'Nothing was saved, and neither were the notes. A month has changed, see canUpdate. Send the files again with update true.'
      : 'No month is new or changed, so the notes were not saved. Send them again with the next import that changes one.'} : {}),saved:fresh.length-replaced.size,...(args.update === true ? {updated:replaced.size} : {}),
      ...answer(year,new Map([...found,...written])),...deletedPeople(back),url:ctx.origin+'/app'},
      resources:[...written.values()].map(({saved}) => ({uri:'trivet://decision/'+saved!.id,name:'Imported month'}))}
  },
})
