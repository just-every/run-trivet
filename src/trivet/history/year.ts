import { accountId } from '../account.ts'
import { parseCsv, writeRows } from '../csv.ts'
import { coverage } from '../decision/coverage.ts'
import { scoping, undatedNote } from '../evidence/scope.ts'
import { day, micros, readSource } from '../evidence/source.ts'
import type { Imported, Report, Submission } from '../model.ts'
import { submission } from '../period.ts'
import { fromSource, PlainError, SourceError, type Source } from '../source-error.ts'
import { reconcile } from '../store.ts'
import { calendar, columnNames, googleDate, headings, span, totalLabel, unknown } from './rows.ts'

// Files that cover many months become one ordinary comparison a month, with the rows of that month only.
// The comparison is kept as the text that will be stored. Two years of them as objects would fill the Worker's memory.
export type Month = {month: string; input: Submission; snapshot: string; line: ReturnType<typeof lineOf>; campaigns: string[]; records: number; /** The rows of the sales file that are stored with it. */ sheet: Uint32Array} & ReturnType<typeof rowsOf>
export type Left = {month: string; reason: 'month_not_over'|'no_campaign_rows'; controlMicros: number|null; historyRows: number; evidenceRows: number}
export const mostMonths = 24
/** What one call can carry in all three files. Measured on the built Worker: 24 months in 3.7 million characters import inside a
 * 70 MB heap and 5.9 million need 110 MB, of the 128 MB a Worker has for everything. */
export const fileLimit = 4_000_000
/** Rows with next to nothing in them cost more than their characters. 350,000 of them fit in that heap and 550,000 do not. */
const mostRows = 400_000
const refuse = (source: Source, message: string) => new SourceError(source,message,true)

const listed = (rows: number[]) => rows.slice(0,20).join(', ')+(rows.length > 20 ? ` and ${rows.length-20} more` : '')
const put = <K,T>(months: Map<K,T[]>, month: K, row: T) => {
  const rows = months.get(month)
  if (rows) rows.push(row)
  else months.set(month,[row])
}
const monthOf = (value = '') => {
  const date = googleDate(value.trim())
  return calendar(date.slice(0,7)).length && (date.length === 7 || Number.isFinite(day(date))) ? date.slice(0,7) : ''
}

const wholeMonths = 'In Meta Ads Manager choose Breakdown, By time, Month or Day, for whole calendar months.'

/** The network's account report. It is the only file here whose totals do not come from the campaign rows. */
function controls(csv: string, account: string, currency: string, running: string) {
  const table = fromSource('accountCsv',() => parseCsv(csv)), google = headings(table,'month','cost')
  const start = google || headings(table,'reporting starts','reporting ends','cost'), {names,currency:inHeading} = columnNames(table[start] ?? [])
  const at = (...labels: string[]) => names.findIndex(name => labels.includes(name))
  const month = at('month'), starts = at('reporting starts'), ends = at('reporting ends'), cost = at('cost'), customer = at('customer id','account id'), code = at('currency code','currency')
  if (month < 0 && (starts < 0 || ends < 0) || cost < 0) throw refuse('accountCsv','Supply an account report with Month and Cost columns, or from Meta Ads Manager with Reporting starts, Reporting ends and Amount spent.')
  if (inHeading && inHeading !== currency) throw refuse('accountCsv','The account report is in another currency.')
  const totals = new Map<string,number>()
  for (const [i,cells] of table.slice(start+1).entries()) {
    const key = monthOf(cells[month]) || span(cells[starts]?.trim() ?? '',cells[ends]?.trim() ?? '',running).slice(0,7), amount = micros((cells[cost] ?? '').trim().replaceAll(',',''))
    const row = start+i+2
    if (!key && (totalLabel(cells[0]) || /^total/i.test(cells[month]?.trim() ?? ''))) continue
    if (!key || amount === null || amount < 0) throw refuse('accountCsv',`Account report row ${row} has no readable Month and Cost.${starts < 0 ? '' : ' '+wholeMonths}`)
    if (customer >= 0 && accountId(cells[customer] ?? '') !== account) throw refuse('accountCsv',`Account report row ${row} is for another account.`)
    if (code >= 0 && cells[code]?.trim().toUpperCase() !== currency) throw refuse('accountCsv',`Account report row ${row} is in another currency.`)
    if (totals.has(key)) throw refuse('accountCsv',`Account report row ${row} repeats a month. Use one row a month.`)
    totals.set(key,amount)
  }
  if (!totals.size || totals.size > mostMonths) throw refuse('accountCsv',`Supply 1 to ${mostMonths} months of account totals.`)
  return totals
}

/** How a campaign file says which month a row belongs to. read gives nothing for a row that names no month or two. */
export function rowMonth(names: string[], running: string) {
  const starts = names.indexOf('reporting starts'), ends = names.indexOf('reporting ends'), reported = starts >= 0 && ends >= 0
  const dates = names.flatMap((name,i) => ['day','date','month'].includes(name) ? [i] : [])
  return {dated:dates.length > 0 || reported,reported,read(cells: string[]) {
    const named = dates.map(index => monthOf(cells[index]))
    const found = new Set(named.some(Boolean) || !reported ? named : [span(cells[starts]?.trim() ?? '',cells[ends]?.trim() ?? '',running).slice(0,7)])
    return found.size === 1 ? [...found][0] : ''
  }}
}

function historyMonths(csv: string, running: string) {
  const table = fromSource('historyCsv',() => parseCsv(csv))
  const start = headings(table,'campaign id'), headers = table[start] ?? []
  const {names} = columnNames(headers), {dated,reported,read} = rowMonth(names,running)
  if (!dated) throw refuse('historyCsv','Supply a Month or Day column, or Reporting starts and Reporting ends, so that each row can be put in its month.')
  const months = new Map<string,string[][]>(), unread: number[] = [], campaign = names.indexOf('campaign id')
  for (const [i,cells] of table.slice(start+1).entries()) {
    const month = read(cells), id = unknown(cells[campaign]?.trim() ?? '')
    if (month) put(months,month,cells)
    // The totals of the whole file belong to no month. The account report is the control. A row with a campaign ID is never one.
    else if (id ? !totalLabel(id) : !/^(total|filtered total)/i.test(cells[0]?.trim() ?? '')) unread.push(start+i+2)
  }
  if (unread.length) throw refuse('historyCsv',`History rows ${listed(unread)} have no readable Month or Day.${reported ? ' '+wholeMonths : ''}`)
  // Meta's Results are leads for one campaign and link clicks for the next. Only the campaigns can say, so they are never added up.
  return {headers,months,results:headers[names.indexOf('conversions')]?.trim().toLowerCase() === 'results'}
}

/** Rows that share a contact, deal, receipt or click stay together, because each can carry evidence for the others. */
function evidenceMonths(csv: string, account: string, asOf: string) {
  const grid = fromSource('evidenceCsv',() => parseCsv(csv))
  if (grid.length > mostRows) throw refuse('evidenceCsv',`The sales file holds ${grid.length.toLocaleString('en-US')} rows and one call carries ${mostRows.toLocaleString('en-US')}. Leave out rows that hold no inquiry, sale or money.`)
  const {rows,finding} = readSource(grid)
  if (finding) throw new SourceError('evidenceCsv',finding)
  const unread = rows.filter(row => row.interaction && !Number.isFinite(day(row.interaction))).map(row => row.row)
  if (unread.length) throw refuse('evidenceCsv',`Rows ${listed(unread)} have an Interaction date that is not YYYY-MM-DD. Convert each to the local date of the account, or leave it blank if nobody knows it.`)
  const parent = rows.map((_,i) => i), first = new Map<string,number>()
  const root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i }
  for (const [i,row] of rows.entries()) for (const field of ['contact','deal','receipt','click'] as const) {
    if (!row[field]) continue
    const key = field+':'+row[field], other = first.get(key)
    if (other === undefined) first.set(key,i)
    else parent[root(i)] = root(other)
  }
  const dated = new Map<number,Set<string>>()
  for (const [i,row] of rows.entries()) if (row.interaction) {
    const months = dated.get(root(i)) ?? new Set<string>()
    dated.set(root(i),months.add(row.interaction.slice(0,7)))
  }
  // A shared click does not date an inquiry. The month's own reading decides which rows have no date, so both agree.
  const scoped = scoping(rows,{account,asOf,month:asOf.slice(0,7)})
  // Linked rows can name thousands of months. Each month points at their one list instead of copying it.
  const linked = new Map<number,number[]>(), months = new Map<string,number[][]>(), undated: typeof rows = []
  for (const [i,row] of rows.entries()) {
    if (!dated.has(root(i)) || scoped(row).notes.has(undatedNote)) undated.push(row)
    else put(linked,root(i),row.row)
  }
  for (const [i,list] of linked) for (const month of dated.get(i)!) put(months,month,list)
  // A receipt repeated for several contacts is one payment. If its amounts disagree, nobody knows which is right.
  const received = new Map<string,Map<string,number|null>>()
  for (const row of undated) if (row.receipt || row.amount) {
    const receipts = received.get(row.currency) ?? new Map<string,number|null>()
    const key = row.receipt || 'row '+row.row, amount = micros(row.amount)
    received.set(row.currency,receipts.set(key,receipts.has(key) && receipts.get(key) !== amount ? null : amount))
  }
  return {grid,months,undated:{rows:undated.map(row => row.row),received:[...received].map(([currency,receipts]) => {
    const amounts = [...receipts.values()]
    return {currency:currency || null,micros:amounts.includes(null) ? null : amounts.reduce<number>((sum,amount) => sum+amount!,0)}
  })}}
}

/** One line a month, to set beside the old tool's own totals. Money is in millionths. sales gives the row that each row
 * of this month has in the whole sales file. */
export function lineOf(report: Report, sales?: number[]) {
  const {period,history,evidence,campaigns} = report, row = (evidenceRow: number) => sales ? sales[evidenceRow-2] : evidenceRow
  const data = coverage(period.currency,history,evidence), sum = (values: (number|null)[]) =>
    values.includes(null) ? null : values.reduce<number>((total,value) => total+value!,0)
  return {
    month:period.month,campaigns:campaigns.length,spendMicros:history.spend,accountMicros:period.controlMicros,differenceMicros:history.variance,
    ...(history.incompleteSpend ? {incompleteSpend:true} : {}),
    reportedConversions:sum(history.campaigns.map(campaign => campaign.conversions)),
    qualified:data.matchedQualified+data.unresolvedQualified,qualifiedWithCampaign:data.matchedQualified,
    won:[...evidence.attributed,...evidence.unresolved].reduce((total,{totals}) => total+totals.won,0),
    received:[...data.values].map(([currency,{matched,unresolved}]) =>
      ({currency,micros:Number(matched.net+unresolved.net),withCampaignMicros:Number(matched.net)})),
    withheld:[...(evidence.exceptions ?? []).map(({kind,reason,rows}) => ({kind,reason,rows:rows.map(row)})),
      ...(evidence.withheldQualified ?? []).map(({reason,rows}) => ({kind:'qualified',reason,rows:rows.map(row)}))],
  }
}

const unusable = /Invalid historical (?:qualification|won) date|Withheld or missing (?:contact|deal) ID/
/** The rows of the sales file that a month reads, and those of them with a stage or booked value that nobody can count. */
export function rowsOf(report: Report, sales?: number[]) {
  const rows = (matches: Report['evidence']['matches']) => Uint32Array.from(new Set(matches.map(({row}) => sales ? sales[row-2] : row)))
  return {rows:rows(report.evidence.matches),uncounted:rows(report.evidence.matches.filter(({reason}) => reason && unusable.test(reason)))}
}

export function yearOf(args: Record<string,unknown>) {
  const text = (key: string, max: number, optional = false) => {
    const value = args[key]
    if (optional && value === undefined) return undefined
    if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0'))
      throw new PlainError(`Supply ${key} within ${max} characters.`)
    return value.trim()
  }
  const account = accountId(text('account',120)!), currency = text('currency',120)!.toUpperCase()
  const extracted = text('extracted',120)!, source = text('source',200)!, notes = text('notes',1000,true)
  const size = ['accountCsv','historyCsv','evidenceCsv'].reduce((sum,key) => sum+String(args[key] ?? '').length,0), most = fileLimit.toLocaleString('en-US')
  if (size > fileLimit) throw new PlainError(`The three files hold ${size.toLocaleString('en-US')} characters and one call carries ${most}. Send the campaign report in two parts by month, each with the same account report and sales file. Months without campaign rows are left out and listed.`)
  const running = extracted.slice(0,7), totals = controls(String(args.accountCsv ?? ''),account,currency,running)
  const history = historyMonths(String(args.historyCsv ?? ''),running), evidence = evidenceMonths(String(args.evidenceCsv ?? ''),account,text('asOf',120)!)
  const months: Month[] = [], left: Left[] = []
  for (const month of [...new Set([...totals.keys(),...history.months.keys(),...evidence.months.keys()])].sort()) {
    const rows = history.months.get(month) ?? [], linked = evidence.months.get(month) ?? [], control = totals.get(month)
    if (month >= extracted.slice(0,7) || !rows.length) {
      left.push({month,reason:month >= extracted.slice(0,7) ? 'month_not_over' : 'no_campaign_rows',
        controlMicros:control ?? null,historyRows:rows.length,evidenceRows:linked.reduce((sum,list) => sum+list.length,0)})
      continue
    }
    const sales = linked.flat().sort((a,b) => a-b)
    if (control === undefined) throw refuse('accountCsv',`The account report has no total for ${month}, which has campaign rows.`)
    const input = submission({...args,account,month,controlMicros:control,historyCsv:writeRows([history.headers,...rows]),
      evidenceCsv:writeRows([evidence.grid[0],...sales.map(row => evidence.grid[row-1])])})
    let report: Report
    try { report = reconcile(input) }
    catch (error) {
      if (error instanceof PlainError) throw new PlainError(`${month}: ${error.message}`)
      if (!(error instanceof SourceError)) throw error
      throw refuse(error.source,`${month}: ${error.plain ? error.message : 'the rows could not be reconciled.'}`)
    }
    const line = lineOf(report,sales)
    if (history.results && report.campaigns.length > 1) line.reportedConversions = null
    months.push({month,input,snapshot:JSON.stringify(report),line,campaigns:report.campaigns.map(c => c.campaign),records:report.evidence.matches.length,
      sheet:Uint32Array.from(sales),...rowsOf(report,sales)})
    history.months.delete(month)
  }
  if (!months.length) throw new PlainError('No closed month in these files has campaign rows.')
  const imported: Omit<Imported,'id'> = {source,...(notes ? {notes} : {}),
    undated:{rows:evidence.undated.rows.length,received:evidence.undated.received}}
  return {account,currency,months,left,undated:evidence.undated,imported}
}
