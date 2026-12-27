import { accountId } from '../account.ts'
import { csvFile, parseCsv, writeRows } from '../csv.ts'
import { coverage } from '../decision/coverage.ts'
import { scoping, undatedNote } from '../evidence/scope.ts'
import { day, micros, sourceReader } from '../evidence/source.ts'
import { completeSum, type Imported, type Report, type Submission } from '../model.ts'
import { submission } from '../period.ts'
import { fromSource, PlainError, quotesNothing, SourceError, TooLarge, type Source } from '../source-error.ts'
import { asCommas } from '../semicolons.ts'
import { reconcile } from '../store.ts'
import { calendar, columnNames, googleDate, headings, rounded, span, summaryRow, totalLabel, unknown } from './rows.ts'

// Files that cover many months become one ordinary comparison a month, with the rows of that month only.
// Only its figures are kept. Two years of the files and comparisons themselves would fill the Worker's memory, so input makes them again.
export type Month = {month: string; input: () => Submission; line: ReturnType<typeof lineOf>; campaigns: string[]; records: number; /** The rows of the sales file that are stored with it. */ sheet: Uint32Array} & ReturnType<typeof rowsOf>
export type Left = {month: string; reason: 'month_not_over'|'no_campaign_rows'; controlMicros: number|null; historyRows: number; evidenceRows: number; /** What customers paid who first wrote in a month without an ad. */ received?: Imported['undated']['received']}
export const mostMonths = 24
/** What one call can carry in all three files. Measured on the built Worker: 24 months in 3.9 million characters import inside a
 * 64 MB heap, half of the 128 MB a Worker has for everything. */
export const fileLimit = 4_000_000
/** Rows with next to nothing in them cost more than their characters. 399,000 of them import inside that heap. */
const mostRows = 400_000
/** A payment without the inquiry it belongs to counts in no month, so a customer's rows stay together. */
const inTwo = 'Send the months in two calls. Each takes the same account report, the campaign rows of its months and every sales row of the customers who wrote in those months, also their later payments. A customer who wrote in both parts goes into both.'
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
  const totals = new Map<string,number>(), holder = [customer,at('account name','account')].filter(index => index >= 0)
  for (const [i,cells] of table.slice(start+1).entries()) {
    // Meta can add one row for the whole file. It names no account.
    if (starts >= 0 && holder.length && holder.every(index => !cells[index]?.trim() || /^results from \d/i.test(cells[index].trim()))) continue
    const key = monthOf(cells[month]) || span(cells[starts]?.trim() ?? '',cells[ends]?.trim() ?? '',running).slice(0,7), amount = micros((cells[cost] ?? '').trim().replaceAll(',',''))
    const row = start+i+2
    if (!key && (totalLabel(cells[0]) || /^total/i.test(cells[month]?.trim() ?? '') || starts >= 0 && !cells[0]?.trim())) continue
    if (!key || amount === null || amount < 0) throw refuse('accountCsv',`Account report row ${row} has no readable Month and Cost.${starts < 0 ? '' : ' '+wholeMonths}${starts < 0 || holder.length ? '' : ' Show the column Account name or Account ID as well, so that the row for the whole file can be told from the months.'}`)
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

/** 15 digits and zeros, or 1.20210E+17. */
const shortened = (id: string) => rounded(id) || /^\d{15}0{1,}$/.test(id)

function historyMonths(csv: string, running: string) {
  const file = fromSource('historyCsv',() => csvFile(csv)), top = Array.from({length:Math.min(10,file.length)},(_,i) => file.row(i))
  const start = headings(top,'campaign id'), headers = top[start] ?? []
  const {names} = columnNames(headers), {dated,reported,read} = rowMonth(names,running)
  if (!dated) throw refuse('historyCsv','Supply a Month or Day column, or Reporting starts and Reporting ends, so that each row can be put in its month.')
  const months = new Map<string,number[]>(), unread: number[] = [], campaign = names.indexOf('campaign id'), title = names.findIndex(name => name === 'campaign' || name === 'campaign name')
  const period = names.flatMap((name,i) => ['day','date','month','reporting starts','reporting ends'].includes(name) ? [i] : []), met = new Set<string>(), called = new Map<string,string>()
  for (let i = start+1; i < file.length; i++) {
    const cells = file.row(i), month = read(cells), id = unknown(cells[campaign]?.trim() ?? '')
    if (shortened(id)) {
      // A spreadsheet that opened the file made these numbers, and two campaigns can now share one. A true number can end in zeros too, and then it stands once for a day or month, under one name in that month.
      const once = JSON.stringify([id,...period.map(index => cells[index]?.trim())]), inMonth = id+' '+month, name = cells[title]?.trim() ?? ''
      if (rounded(id) || met.has(once) || (called.get(inMonth) ?? name) !== name) throw refuse('historyCsv',`History row ${i+1} has a campaign ID that a spreadsheet has shortened, so campaigns can no longer be told apart. Download the report again and send the file unopened.`)
      met.add(once)
      called.set(inMonth,name)
    }
    if (month) put(months,month,i)
    // The totals of the whole file belong to no month. The account report is the control. A row with a campaign ID is never one.
    else if (id ? !totalLabel(id) : !/^(total|filtered total)/i.test(cells[0]?.trim() ?? '') && !(reported && summaryRow(id,cells[title] ?? ''))) unread.push(i+1)
  }
  if (unread.length) throw refuse('historyCsv',`History rows ${listed(unread)} have no readable Month or Day.${reported ? ' '+wholeMonths : ''}`)
  // Meta's Results are leads for one campaign and link clicks for the next. Only the campaigns can say, so they are never added up.
  return {months,results:headers[names.indexOf('conversions')]?.trim().toLowerCase() === 'results',
    csv:(rows: number[]) => writeRows([headers,...rows.map(file.row)])}
}

/** Rows that share a contact, deal, receipt or click stay together, because each can carry evidence for the others.
 * Only numbers are kept for each row, and its cells are read again where they are needed. */
function evidenceMonths(csv: string, account: string, asOf: string) {
  const file = fromSource('evidenceCsv',() => csvFile(csv)), count = Math.max(0,file.length-1)
  if (file.length > mostRows) throw refuse('evidenceCsv',`The sales file holds ${file.length.toLocaleString('en-US')} rows and one call carries ${mostRows.toLocaleString('en-US')}. First leave out rows that hold no inquiry, sale or money. If that is not enough: ${inTwo}`)
  const head = file.length ? file.row(0) : [], {finding,read} = sourceReader(head)
  if (finding) throw new SourceError('evidenceCsv',finding)
  const source = (i: number) => {
    const row = read(file.row(i+1),i+2)
    if (typeof row === 'string') throw new SourceError('evidenceCsv',row)
    return row
  }
  const parent = Uint32Array.from({length:count},(_,i) => i), first = {contact:new Map<string,number>(),deal:new Map<string,number>(),receipt:new Map<string,number>(),click:new Map<string,number>()}
  const root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i }
  let qualified = false
  const names: string[] = [], numbers = new Map<string,number>(), monthAt = new Int32Array(count).fill(-1), money = new Uint8Array(count), unread: number[] = []
  for (let i = 0; i < count; i++) {
    const row = source(i)
    money[i] = Number(!!(row.receipt || row.amount))
    if (row.qualified) qualified = true
    if (row.interaction && !Number.isFinite(day(row.interaction))) unread.push(i+2)
    else if (row.interaction) {
      const month = row.interaction.slice(0,7)
      if (!numbers.has(month)) numbers.set(month,names.push(month)-1)
      monthAt[i] = numbers.get(month)!
    }
    for (const field of ['contact','deal','receipt','click'] as const) {
      if (!row[field]) continue
      const other = first[field].get(row[field])
      if (other === undefined) first[field].set(row[field],i)
      else parent[root(i)] = root(other)
    }
  }
  if (unread.length) throw refuse('evidenceCsv',`Rows ${listed(unread)} have an Interaction date that is not YYYY-MM-DD. Convert each to the local date of the account, or leave it blank if nobody knows it.`)
  // Most linked rows name one month, and some name thousands.
  const month = new Int32Array(count).fill(-1), more = new Map<number,Set<number>>()
  for (let i = 0; i < count; i++) {
    parent[i] = root(i)
    if (monthAt[i] < 0) continue
    const group = parent[i]
    if (month[group] < 0) month[group] = monthAt[i]
    else if (month[group] !== monthAt[i]) more.set(group,(more.get(group) ?? new Set<number>()).add(monthAt[i]))
  }
  const undated = Uint8Array.from(parent,group => Number(month[group] < 0))
  // A shared click does not date an inquiry. The month's own reading decides which rows have no date, so both agree.
  // It needs nothing but the rows linked to this one, so a few thousand are read at a time.
  const open = new Uint8Array(count)
  for (let i = 0; i < count; i++) if (monthAt[i] < 0 && !undated[i]) open[parent[i]] = 1
  const mixed = Uint32Array.from(parent.keys()).filter(i => open[parent[i]]).sort((a,b) => parent[a]-parent[b] || a-b)
  for (let from = 0, to = 0; from < mixed.length; from = to) {
    to = Math.min(from+5000,mixed.length)
    while (to < mixed.length && parent[mixed[to]] === parent[mixed[to-1]]) to++
    const some = mixed.subarray(from,to), rows = Array.from(some,source), scoped = scoping(rows,{account,asOf,month:asOf.slice(0,7)})
    for (const [n,row] of rows.entries()) if (!row.interaction && scoped(row).notes.has(undatedNote)) undated[some[n]] = 1
  }
  const linked = new Uint32Array(count), sizes = new Map<string,number>(), without: number[] = []
  for (let i = 0; i < count; i++) if (undated[i]) without.push(i+2); else linked[parent[i]]++
  for (let i = 0; i < count; i++) if (linked[i]) for (const n of [month[i],...more.get(i) ?? []]) sizes.set(names[n],(sizes.get(names[n]) ?? 0)+linked[i])
  const named = new Set<string>()
  for (const number of without) {
    const row = source(number-2)
    if (row.campaign && (row.qualified || row.won || money[number-2])) named.add(row.campaign)
  }
  /** What these rows say was paid, for rows that no saved month counts. */
  function received(rows: number[]) {
    // A receipt repeated for several contacts is one payment. If its amounts disagree, nobody knows which is right.
    const currencies = new Map<string,Map<string,number|null>>()
    for (const number of rows) {
      if (!money[number-2]) continue
      const row = source(number-2), receipts = currencies.get(row.currency) ?? new Map<string,number|null>(), amount = micros(row.amount)
      // A row without a receipt ID is a payment of its own.
      const key = row.receipt ? 'receipt '+row.receipt : 'rows', before = receipts.get(key)
      currencies.set(row.currency,receipts.set(key,!receipts.has(key) ? amount : row.receipt ? before === amount ? amount : null
        : before === null || amount === null ? null : before!+amount))
    }
    return [...currencies].map(([currency,receipts]) => {
      const amounts = [...receipts.values()]
      return {currency:currency || null,micros:amounts.includes(null) ? null : amounts.reduce<number>((sum,amount) => sum+amount!,0)}
    })
  }
  return {
    /** How many rows each month reads. */ sizes,
    sheet:{...(qualified ? {qualified:true as const} : {}),...(named.size ? {undated:[...named].sort()} : {})},
    rows(name: string): number[] {
      const number = numbers.get(name), rows: number[] = []
      if (number !== undefined) for (let i = 0; i < count; i++)
        if (!undated[i] && (month[parent[i]] === number || more.get(parent[i])?.has(number))) rows.push(i+2)
      return rows
    },
    csv:(rows: number[]) => writeRows([head,...rows.map(row => file.row(row-1))]),
    undated:{rows:without,received:received(without)},received,
    /** Not of another ad account. A row can leave the account blank. */
    own:(rows: number[]) => rows.filter(row => { const named = source(row-2).account; return !named || named === account })}
}

/** One line a month, to set beside the old tool's own totals. Money is in millionths. sales gives the row that each row
 * of this month has in the whole sales file. */
export function lineOf(report: Report, sales?: number[]) {
  const {period,history,evidence,campaigns} = report, row = (evidenceRow: number) => sales ? sales[evidenceRow-2] : evidenceRow
  const data = coverage(period.currency,history,evidence)
  return {
    month:period.month,campaigns:campaigns.length,spendMicros:history.spend,accountMicros:period.controlMicros,differenceMicros:history.variance,
    ...(history.incompleteSpend ? {incompleteSpend:true} : {}),
    reportedConversions:completeSum(history.campaigns.map(campaign => campaign.conversions)),
    qualified:data.qualified,qualifiedWithCampaign:data.matchedQualified,won:data.won,
    // The zeros below are then defaults, as in the months of trivet.decision.list.
    ...(evidence.noPayments ? {noPayments:true} : {}),
    ...(data.pending.size ? {pendingReceipts:true} : {}),
    received:[...data.values.keys()].map(currency => {
      const {total,matched} = data.received(currency)
      return {currency,micros:total,withCampaignMicros:matched === null ? null : Number(matched)}
    }),
    withheld:[...(evidence.exceptions ?? []).map(({kind,reason,rows}) => ({kind,reason,rows:rows.map(row)})),
      ...(evidence.withheldQualified ?? []).map(({reason,rows}) => ({kind:'qualified',reason,rows:rows.map(row)}))],
  }
}

/** What nobody is told by the totals alone: rows of another ad account or of a month without ads, and rows whose stage date or campaign Trivet cannot use. */
function look(months: Month[], account: string, idle: number[]) {
  const other = new Set<number>(), dates = new Set<number>(), campaign = new Set<number>()
  for (const {sheet,rows,uncounted,unnamed} of months) {
    const read = new Set(rows)
    for (const row of sheet) if (!read.has(row)) other.add(row)
    for (const row of uncounted) dates.add(row)
    for (const row of unnamed) campaign.add(row)
  }
  const sorted = (rows: Set<number>) => [...rows].sort((a,b) => a-b)
  return [
    {rows:sorted(other),says:`These rows name another ad account than ${account}, so nothing in them counts here.`},
    {rows:sorted(dates),says:'A qualified or won date is unreadable, or the contact or deal ID is missing, so that stage or booked value is not counted. Dates are YYYY-MM-DD.'},
    {rows:sorted(new Set(idle)),says:'These customers wrote in a month in which the campaign report has no ad, so the month is left out and nothing in it counts, also not for an ad that ended before. To count it, add a row for that month to the campaign report with the ad that ended and 0 spend, and a total of 0 to the account report.'},
    {rows:sorted(campaign),says:'The campaign ID has no row in the month in which the customer wrote. The money counts as received and that month credits it to no ad. If the ad ran in another saved month, All months by ad credits it there. Otherwise a spreadsheet can have shortened the number.'},
  ].filter(({rows}) => rows.length)
}

const unusable = /Invalid historical (?:qualification|won) date|Withheld or missing (?:contact|deal) ID/
/** The rows of the sales file that a month reads, and those of them with a stage or booked value that nobody can count. */
export function rowsOf(report: Report, sales?: number[]) {
  const rows = (matches: Report['evidence']['matches']) => Uint32Array.from(new Set(matches.map(({row}) => sales ? sales[row-2] : row)))
  const because = (pattern: RegExp) => rows(report.evidence.matches.filter(({reason}) => reason && pattern.test(reason)))
  // A zero in a monthly total can be just a default. Keep the currencies that actually had cash entries.
  const paidIn = new Set(report.evidence.matches.flatMap(m => m.net || m.measuredZero ? [m.currency] : []))
  return {rows:rows(report.evidence.matches),uncounted:because(unusable),unnamed:because(/Campaign ID absent from account history/),paidIn}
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
  const [first,second,third] = ['accountCsv','historyCsv','evidenceCsv'].map(key => String(args[key] ?? '').length), size = first+second+third
  if (size > fileLimit) throw new PlainError(`The three files hold ${size.toLocaleString('en-US')} characters and one call carries ${fileLimit.toLocaleString('en-US')}. ${third > second ? inTwo
    : 'Send the campaign report in two parts by month, each with the same account report and sales file. Months without campaign rows are left out and listed.'}`)
  const file = (source: Source) => asCommas(String(args[source] ?? ''),source)
  const running = extracted.slice(0,7), totals = controls(file('accountCsv'),account,currency,running)
  const history = historyMonths(file('historyCsv'),running), evidence = evidenceMonths(file('evidenceCsv'),account,text('asOf',120)!)
  const months: Month[] = [], left: Left[] = [], idle: number[] = [], large: [string,string][] = []
  for (const month of [...new Set([...totals.keys(),...history.months.keys(),...evidence.sizes.keys()])].sort()) {
    const rows = history.months.get(month) ?? [], control = totals.get(month)
    if (month >= extracted.slice(0,7) || !rows.length) {
      const over = month < extracted.slice(0,7), lost = over ? evidence.own(evidence.rows(month)) : [], received = evidence.received(lost)
      left.push({month,reason:over ? 'no_campaign_rows' : 'month_not_over',
        controlMicros:control ?? null,historyRows:rows.length,evidenceRows:evidence.sizes.get(month) ?? 0,...(received.length ? {received} : {})})
      idle.push(...lost)
      continue
    }
    const sales = evidence.rows(month)
    if (control === undefined) throw refuse('accountCsv',`The account report has no total for ${month}, which has campaign rows.`)
    const input = (): Submission => ({...submission({...args,account,month,controlMicros:control,historyCsv:history.csv(rows),evidenceCsv:evidence.csv(sales)}),sheet:evidence.sheet})
    // A finding numbers the rows of this month. The reader has the whole file.
    const inFile = (finding: string) => finding.replace(/^Rows (\d+(?:, \d+)*)/,(_all,numbers: string) => `Rows ${listed(numbers.split(', ').map(number => rows[Number(number)-2]+1))}`)
    let report: Report
    try { report = reconcile(input()) }
    catch (error) {
      if (error instanceof TooLarge) { large.push([month,`${month} with ${rows.length.toLocaleString('en-US')} campaign rows and ${sales.length.toLocaleString('en-US')} sales rows`]); continue }
      if (error instanceof PlainError) throw new PlainError(`${month}: ${error.message}`)
      if (!(error instanceof SourceError)) throw error
      throw refuse(error.source,`${month}: ${error.plain ? inFile(error.message) : 'the rows could not be reconciled.'}`)
    }
    const because = report.history.incompleteSpend ? report.history.findings.filter(quotesNothing).slice(0,20).map(inFile) : []
    const line = {...lineOf(report,sales),...(because.length ? {incompleteBecause:because} : {})}
    if (history.results && report.campaigns.length > 1) line.reportedConversions = null
    months.push({month,input,line,campaigns:report.campaigns.map(c => c.campaign),records:report.evidence.matches.length,
      sheet:Uint32Array.from(sales),...rowsOf(report,sales)})
  }
  if (large.length) throw new PlainError(`Too large for one comparison, and a month cannot be split: ${large.map(([,text]) => text).join(', ')}. Nothing was saved. Take out of the files the columns Trivet does not read and the rows that hold no spend, inquiry, sale or money.${months.length ? ` To bring in the other months first, take the campaign rows of ${large.map(([month]) => month).join(', ')} out of the campaign report.` : ''}`)
  if (!months.length) throw new PlainError('No closed month in these files has campaign rows.')
  const imported: Omit<Imported,'id'> = {source,...(notes ? {notes} : {}),
    undated:{rows:evidence.undated.rows.length,received:evidence.undated.received}}
  return {account,currency,asOf:text('asOf',120)!,months,left,undated:evidence.undated,look:look(months,account,idle),imported}
}
