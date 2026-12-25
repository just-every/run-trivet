import { defineTool, ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { facts, permit } from '../authority.ts'
import { latestDrafts } from '../budget/drafts.ts'
import { parseCsv, readsAsFormula, writeRows } from '../csv.ts'
import { unreplaced } from '../decision/revisit.ts'
import { knownColumn } from '../evidence/source.ts'
import type { Imported, Report, Submission } from '../model.ts'
import { withoutDeleted } from '../people.ts'
import { columnNames, headings } from './rows.ts'
import { mostMonths, rowMonth } from './year.ts'

/** One answer stops before the month that would pass this many characters and names it in next. */
export const answerLimit = 1_500_000
const monthPattern = {type:'string',pattern:'^[0-9]{4}-(0[1-9]|1[0-2])$'}
const decimal = (micros: number) => (micros/1e6).toFixed(6).replace(/\.?0+$/,'')

type FileSet = {months: string[]; input: Submission; sources: Set<string>; totals: string[][]; history: string[][]; evidence: string[][]; counts: Map<string,number>}

/** The spend rows of one month. A file can hold a whole year beside it. A file that names no month gets the one it was compared for. */
function spendRows({historyCsv,month,extracted}: Submission) {
  const table = parseCsv(historyCsv), start = headings(table,'campaign id'), headers = table[start] ?? []
  const {dated,read} = rowMonth(columnNames(headers).names,extracted.slice(0,7)), rows = table.slice(start+1)
  return dated ? {headers,rows:rows.filter(row => read(row) === month)} : {headers:[...headers,'Month'],rows:rows.map(row => [...row,month])}
}
/** Sales rows with the columns Trivet reads. Any other column can hold what the owner never meant an agent to have. */
function salesRows({evidenceCsv}: Submission) {
  const [headers = [],...rows] = parseCsv(evidenceCsv), kept = headers.flatMap((name,i) => knownColumn(name) ? [i] : [])
  const pick = (row: string[]) => kept.map(i => row[i] ?? '')
  return {headers:pick(headers),rows:rows.map(pick),omitted:headers.length-kept.length}
}

async function takeOut(db: D1Database, from: string, to: string) {
  const {results} = await db.prepare(`SELECT id,month,length(sources) AS size FROM trivet_decisions WHERE month>=? AND month<=? AND ${unreplaced} ORDER BY month,rowid`)
    .bind(from,to).all<{id: string; month: string; size: number}>()
  const sets = new Map<string,FileSet>(), decisions = [], imports = new Map<string,Imported>()
  // A person deleted earlier can be back through an older backup or an old file. They never leave in an export.
  const without = await withoutDeleted(db)
  let size = 0, next: string|null = null, omitted = 0, cleaned = 0
  for (const month of new Set(results.map(row => row.month))) {
    const rows = results.filter(row => row.month === month)
    size += rows.reduce((sum,row) => sum+row.size,0)
    if (size > answerLimit && sets.size) { next = month; break }
    for (const {id} of rows) {
      const row = (await db.prepare('SELECT recorded,actor,snapshot,sources FROM trivet_decisions WHERE id=?').bind(id)
        .first<{recorded: string; actor: string; snapshot: string; sources: string}>())!
      const kept = without(row)
      if (kept) { row.snapshot = kept.snapshot; row.sources = kept.sources; cleaned++ }
      const input = JSON.parse(row.sources) as Submission, {review,revisit,imported} = JSON.parse(row.snapshot) as Report
      if (imported) imports.set(imported.id,imported)
      if (review) decisions.push({month,account:input.account,id,recorded:row.recorded,actor:row.actor,calls:review.calls,reasons:review.reasons,revisit})
      const spend = spendRows(input), sales = salesRows(input)
      omitted = Math.max(omitted,sales.omitted)
      // Months share a set only if one import could take them together. Two comparisons of one month never do, or its spend would count twice.
      const alike = JSON.stringify([input.account,input.currency,input.timeZone,input.qualification,input.windowDays,spend.headers,sales.headers])
      let nth = 0
      while (sets.get(alike+nth)?.months.includes(month)) nth++
      const set = sets.get(alike+nth) ?? {months:[],input,sources:new Set<string>(),totals:[['Account ID','Month','Currency code','Cost']],history:[spend.headers],evidence:[sales.headers],counts:new Map<string,number>()}
      sets.set(alike+nth,set)
      set.months.push(month)
      set.sources.add(imported?.source ?? 'Trivet')
      set.input = {...set.input,extracted:[set.input.extracted,input.extracted].sort()[1],asOf:[set.input.asOf,input.asOf].sort()[1]}
      set.totals.push([input.account,month,input.currency,decimal(input.controlMicros)])
      for (const cells of spend.rows) set.history.push(cells)
      // A customer with inquiries in two months is kept with both. The row comes out once, and a row that was there twice in one month comes out twice.
      const seen = new Map<string,number>()
      for (const cells of sales.rows) {
        const key = JSON.stringify(cells), count = (seen.get(key) ?? 0)+1
        seen.set(key,count)
        if (count > (set.counts.get(key) ?? 0)) { set.counts.set(key,count); set.evidence.push(cells) }
      }
    }
  }
  const files = [...sets.values()].map(({months,input:{account,currency,timeZone,qualification,windowDays,extracted,asOf},sources,totals,history,evidence}) => ({
    months,import:{account,currency,timeZone,qualification,windowDays,extracted,asOf,source:[...sources].join(' and ').slice(0,200),
      accountCsv:writeRows(totals),historyCsv:writeRows(history),evidenceCsv:writeRows(evidence)}}))
  const formulaCells = [...sets.values()].reduce((sum,{history,evidence}) => sum+[...history.slice(1),...evidence.slice(1)].flat().filter(readsAsFormula).length,0)
  return {from,to,next,files,decisions,...(formulaCells ? {formulaCells:{count:formulaCells,next:'A spreadsheet can take these cells for formulas. The files keep them as they came in, so that Trivet takes them back. Import every column as text and do not open the files with a double click.'}} : {}),imports:[...imports.values()],...(omitted ? {omittedSalesColumns:omitted} : {}),
    ...(cleaned ? {leftOutDeleted:{comparisons:cleaned,next:'Somebody deleted earlier is back in these saved months and was left out of the files, so the files say less than trivet.decision.list. Send the deletions list from trivet.person.find to trivet.person.delete.'}} : {}),providerWrites:0}
}

/** Budgets have a permission of their own. An agent without it is told that they are missing, not that there are none. */
async function budgetsOf({db,scopes}: ToolContext, from: string, to: string) {
  if (!scopes.includes('budgets:read')) return {budgetsLeftOut:'This access has no budgets:read, so the budget drafts are not in this answer. Use one that has it, or trivet.budget.read.'}
  const {drafts,complete} = await latestDrafts(db,200,from,to)
  return {budgets:drafts.map(({id,recorded,actor,proposal}) => ({id,recorded,actor,...proposal})),...(complete ? {} : {moreBudgets:'Only the newest 200 are here. Ask for fewer months.'})}
}

const span = (args:Record<string,unknown>) => {
  const [from,to] = [String(args.from),String(args.to)], at = (value: string) => Number(value.slice(0,4))*12+Number(value.slice(5))
  if (to < from || at(to)-at(from) >= mostMonths) throw new ToolRefusal('invalid_arguments',`Supply from and to, YYYY-MM, covering up to ${mostMonths} months.`)
  return [from,to] as const
}

export const historyExport = defineTool({
  name:'trivet.history.export',scope:'decisions:read',readOnly:true,title:'Take saved months out as files',
  classes:['sensitive'],clauses:['ADS-HISTORY-001','ADS-EVIDENCE-001','ADS-DECISION-001','ADS-AGENT-001'],outputSchema:{type:'object'},untrusted:true,
  description:'Get saved months back as CSV files, for a spreadsheet, another tool, a backup or because the company leaves Trivet. For each group of alike months, import holds the account totals, the campaign rows and the inquiry, order and payment rows with their dates, exactly as trivet.history.preview and trivet.history.import take them. decisions holds what was decided, by whom and why. imports holds the source, the notes and the sum of the sales rows with no inquiry date, which Trivet counted but never kept. Imports of the same sheet repeat the same undated rows, so never add them up. A customer deleted with trivet.person.delete is never in the files. formulaCells counts the cells a spreadsheet can take for formulas: tell the owner to import every column as text. Only the current version of each month. Up to 24 months. When next is a month, call again from there. Nothing is removed. budgets holds the latest version of each budget draft for these months, with its limit, if this access also has budgets:read. Every answer of a long export repeats them. Guide: docs/move-in.md.',
  inputSchema:{type:'object',properties:{from:monthPattern,to:monthPattern},required:['from','to'],additionalProperties:false},
  async classify(args,ctx) {
    permit(ctx.person)
    const row = await ctx.db.prepare(`SELECT sum(1+json_array_length(snapshot,'$.evidence.matches')) AS measure FROM trivet_decisions WHERE month>=? AND month<=? AND ${unreplaced}`)
      .bind(...span(args)).first<{measure: number|null}>(), budgets = await budgetsOf(ctx,...span(args))
    return facts((row?.measure ?? 0)+('budgets' in budgets ? budgets.budgets!.length : 0) || 1)
  },
  async run(args,ctx) { permit(ctx.person); return {result:{...await takeOut(ctx.db,...span(args)),...await budgetsOf(ctx,...span(args))}} },
})
