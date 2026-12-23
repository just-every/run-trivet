import { runningPair } from '../../modules/agent-door/pairing.ts'
import { defineTool, prepareBearerWrite, ToolRefusal, type JsonSchemaObject, type ToolContext } from '../../modules/agent-door/index.ts'
import { retire } from '../../modules/agent-door/retired-refs.ts'
import { quote } from '../adbuy/review.ts'
import { facts, invalid, permit } from '../authority.ts'
import type { Imported, Submission } from '../model.ts'
import { fileLimit, mostMonths, yearOf, type Month } from './year.ts'

const text = {type:'string',minLength:1,maxLength:300}
const csv = {type:'string',minLength:1}
const importId = {type:'string',pattern:'^[a-f0-9]{64}$'}
const files = {
  account:text,currency:text,timeZone:{...text,description:'The time zone of the ad account, such as America/Chicago.'},
  extracted:{...text,description:'The day the ad files were downloaded, YYYY-MM-DD. Months that were not over by then are left out and listed.'},
  asOf:{...text,description:'The day the sales records were taken, YYYY-MM-DD, on or after extracted.'},
  qualification:{...text,description:'What makes an inquiry qualified, with a version.'},windowDays:{type:'integer',minimum:1,maximum:3650},
  source:{...text,maxLength:200,description:'Where the files come from, such as "Google Ads, downloaded by the agency" or "Meta Ads Manager".'},
  notes:{type:'string',minLength:1,maxLength:1000,description:'What a later reader must know about the old figures, such as conversions counted twice. Shown beside every month.'},
  accountCsv:{...csv,description:`The ad account’s own report by month: Google Ads with Month and Cost, or Meta Ads Manager with Reporting starts, Reporting ends and Amount spent. Up to ${mostMonths} months.`},
  historyCsv:{...csv,description:`Campaign report as downloaded in .csv. Google Ads: Campaign ID, Campaign, Month or Day, Cost, Clicks, Impr. and Conversions. Title and total rows can stay. Meta Ads Manager, broken down by month or day: Campaign ID, Campaign name, Reporting starts, Reporting ends, Amount spent, Link clicks, Impressions and Results. The three files together can hold ${fileLimit.toLocaleString('en-US')} characters, or about 1,700,000 if a person must approve the import.`},
  evidenceCsv:{...csv,description:'Inquiries, jobs and money received for the whole time, in the same columns as trivet.decision.compare. Put your Account ID on every row, also when nobody knows the ad: without it the money is withheld. Leave Campaign ID blank if the ad is unknown and a date blank if nobody knows it.'},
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

type Status = 'new'|'saved'|'already_saved'|'differs'
type Saved = {id: string; month: string; imported: string|null}
// The day a file was downloaded does not make it a different file.
const same = (a: Submission, b: Submission) => (['historyCsv','evidenceCsv','controlMicros','currency','timeZone','windowDays','qualification'] as const)
  .every(key => a[key] === b[key])

/** What Trivet already holds for these months. A month that has a comparison is never written again. */
async function held(db: D1Database, year: Year) {
  const {results} = await db.prepare(`SELECT id,month,json_extract(snapshot,'$.imported.id') AS imported FROM trivet_decisions
    WHERE account=? AND month IN (SELECT value FROM json_each(?)) ORDER BY recorded DESC,rowid DESC`)
    .bind(year.account,JSON.stringify(year.months.map(row => row.month))).all<Saved>()
  const inputs = new Map(year.months.map(row => [row.month,row.input])), matches = new Set<string>()
  // Read the saved files a few months at a time, because all of them together can be as large as the ones sent.
  for (let i = 0; i < results.length; i += 6) {
    const page = await db.prepare('SELECT id,month,sources FROM trivet_decisions WHERE id IN (SELECT value FROM json_each(?))')
      .bind(JSON.stringify(results.slice(i,i+6).map(saved => saved.id))).all<{id: string; month: string; sources: string}>()
    for (const saved of page.results) if (same(JSON.parse(saved.sources),inputs.get(saved.month)!)) matches.add(saved.id)
  }
  return new Map(year.months.map(row => {
    const rows = results.filter(saved => saved.month === row.month), match = rows.find(saved => matches.has(saved.id))
    return [row.month,{status:(match ? 'already_saved' : rows.length ? 'differs' : 'new') as Status,saved:match ?? rows[0]}]
  }))
}

function answer(year: Year, held: Map<string,{status: Status; saved?: {id: string; imported: string|null}}>) {
  const months = year.months.map(row => {
    const found = held.get(row.month)!
    return {...row.line,status:found.status,...(found.saved ? {id:found.saved.id,importId:found.saved.imported} : {})}
  })
  const total = (key: 'spendMicros'|'accountMicros'|'differenceMicros'|'qualified'|'won') => months.reduce((sum,row) => sum+row[key],0)
  return {
    account:year.account,currency:year.currency,months,
    totals:{months:months.length,spendMicros:total('spendMicros'),accountMicros:total('accountMicros'),differenceMicros:total('differenceMicros'),
      qualified:total('qualified'),won:total('won'),
      receivedMicros:months.reduce((sum,row) => sum+row.received.find(({currency}) => currency === year.currency)!.micros,0)},
    leftOut:{months:year.left,noInquiryDate:year.undated},providerWrites:0,
  }
}

export const historyPreview = defineTool({
  ...shared,name:'trivet.history.preview',scope:'decisions:read',readOnly:true,title:'Preview past months from another tool',
  description:'Check up to 24 closed months of Google Ads or Meta Ads Manager files and sales at once, without saving. Returns one line a month to set beside the old tool’s totals, the rows it could not use by their row number in your file, and what it left out: months that are not over, and inquiries nobody dated, which count in no month. reportedConversions is the network’s own count. Google can count one web form twice, and Meta’s Results can be leads for one campaign and link clicks for another, so say it in notes. status is new, already_saved or differs (another comparison holds that month and stays as it is). Then send the same arguments to trivet.history.import. Guide: docs/move-in.md.',
  inputSchema:schema,
  classify(args,ctx) { return measure(read(args,ctx)) },
  async run(args,ctx) { const year = read(args,ctx); return {result:answer(year,await held(ctx.db,year))} },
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

/** All the new months or none. Each statement runs only if the one before it wrote its row. */
async function save(ctx: ToolContext, year: Year, rows: Month[]) {
  const {db,actor,person} = ctx, recorded = new Date(ctx.now()).toISOString()
  const key = ['trivet.history.import',person.id,ctx.agent.id,ctx.idempotencyKey], id = await hex(key)
  const columns = 'INSERT INTO trivet_decisions(id,recorded,actor,account,month,snapshot,sources,actor_id) SELECT ?,?,?,?,?,?,?,? WHERE'
  const imported = `,"imported":${JSON.stringify({id,...year.imported} satisfies Imported)}}`
  const saved = await Promise.all(rows.map(async ({month,input,snapshot}) => ({month,id:await hex([...key,month]),values:[recorded,actor.label,input.account,month,
    snapshot.slice(0,-1)+imported,JSON.stringify(input),person.id]})))
  const [first,...others] = saved
  const events = await Promise.all(saved.map(async row => {
    const uri = 'trivet://decision/'+row.id, eventId = 'trivet-record-'+row.id
    const event = await retire(db,{id:eventId,type:'decision.recorded',uri,actor:{kind:'agent',...actor},at:recorded,decision:row.id})
    return db.prepare(`INSERT INTO agent_door_events(id,uri,event) SELECT ?,?,${event.sql} WHERE changes()=1 ON CONFLICT(id) DO NOTHING`).bind(eventId,uri,event.value)
  }))
  await commit(ctx,prepareBearerWrite(ctx,`${columns} NOT EXISTS(SELECT 1 FROM trivet_decisions
      WHERE account=? AND month IN (SELECT value FROM json_each(?))) AND ${running} AND`,
    first.id,...first.values,year.account,JSON.stringify(rows.map(row => row.month)),person.id,ctx.consent ?? null),
  [...others.map(row => db.prepare(`${columns} changes()=1`).bind(row.id,...row.values)),...events])
  const {results} = await db.prepare('SELECT id FROM trivet_decisions WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(saved.map(row => row.id))).all()
  if (results.length !== saved.length) await refuse(db,'months_changed','Nothing was imported, because one of these months was saved by someone else meanwhile. Preview the same files again.')
  return new Map(saved.map(row => [row.month,{status:'saved' as Status,saved:{id:row.id,imported:id}}]))
}

// A month that someone has decided on or revised since is theirs, so it stays with every version of it.
const mine = `json_extract(snapshot,'$.imported.id')=? AND NOT EXISTS(SELECT 1 FROM trivet_decisions other
  WHERE other.account=trivet_decisions.account AND other.month=trivet_decisions.month AND other.id<>trivet_decisions.id)`
async function importMonths(db: D1Database, id: string) {
  const {results} = await db.prepare(`SELECT DISTINCT month,account,${mine} AS removable FROM trivet_decisions
    WHERE json_extract(snapshot,'$.imported.id')=? ORDER BY month`).bind(id,id).all<{month: string; account: string; removable: number}>()
  return results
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

const usd = (micros: number, currency: string) => currency+' '+(micros/1e6).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
export const historyImport = defineTool({
  ...shared,name:'trivet.history.import',scope:'decisions:write',readOnly:false,classes:['sensitive','destructive'],title:'Import past months from another tool',
  description:'Save what trivet.history.preview showed, with the same arguments. Each new closed month becomes its own comparison, marked imported with its source, all of them or none. A month that already has a comparison is left as it is, so the same files change nothing the second time. Send undo with an importId alone to remove that import. It keeps any month someone has decided on or revised since. No ad changes.',
  inputSchema:{type:'object',properties:{...files,undo:importId},additionalProperties:false},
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
      return {target:{id:args.undo,name:months.length ? 'Google Ads '+months[0].account : 'Imported months'},items:[`Remove ${gone.length} imported months${named(gone)}`,
        ...gone.length < months.length ? [`Keep ${months.length-gone.length} that people have worked on${named(months.filter(row => !row.removable))}`] : []]}
    }
    const year = read(args,ctx), {months,imported} = year, {input} = months[0]
    return {target:{name:'Google Ads '+year.account},items:[`${months.length} past months in these files: ${months.map(row => row.month).join(', ')}`,
      usd(months.reduce((sum,{line}) => sum+line.spendMicros,0),year.currency)+' of past spend','From '+quote(imported.source),
      ...(imported.notes ? ['Notes: '+quote(imported.notes)] : []),`Ads files of ${input.extracted}, sales records of ${input.asOf}, ${quote(input.timeZone)}`,
      `Qualified within ${input.windowDays} days: ${quote(input.qualification)}`,'A month that already has a comparison stays as it is.','Past figures only. No ads change.']}
  },
  async run(args,ctx) {
    permit(ctx.person)
    if (typeof args.undo === 'string') return {result:await undo(ctx,args.undo)}
    if (!ctx.idempotencyKey) throw new ToolRefusal('idempotency_key_required','Importing past months needs an idempotency_key.')
    const year = read(args,ctx), found = await held(ctx.db,year)
    const fresh = year.months.filter(row => found.get(row.month)!.status === 'new')
    const written = fresh.length ? await save(ctx,year,fresh) : new Map()
    return {result:{...(fresh.length ? {importId:[...written.values()][0].saved.imported} : {}),saved:fresh.length,
      ...answer(year,new Map([...found,...written])),url:ctx.origin+'/app'},
      resources:[...written.values()].map(({saved}) => ({uri:'trivet://decision/'+saved.id,name:'Imported month'}))}
  },
})
