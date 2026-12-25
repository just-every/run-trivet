// Moving Calloway Drain & Boiler from an agency-run Google Ads account and an office spreadsheet into Trivet on Wednesday
// 14 April 2032, then its first week, Monday 19 to Friday 23 April. Everything runs on the built Worker through /mcp.
// The company, its people and its files are invented: see move-in-files.mjs. Only Google is simulated. The script takes the
// part of Nell (owner), Theo (the inquiry sheet), Inés (the agency) and Google, and says so in the trace each time.
//   TRIVET_MOVE_TRACE=/tmp/move.txt node --experimental-strip-types --test tests/move-in.test.mjs
import { appendFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { autonomousPolicy, heldPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { parseCsv, readsAsFormula, writeRows } from '../src/trivet/csv.ts'
import { campaignWorker, Response } from './campaign-worker.mjs'
import { campaigns, controls, daily, files, months, promise, rules, sheet, spent, through, today } from './move-in-files.mjs'

// The signer, the store and the Worker share one moved clock.
const RealDate = Date
let shift = 0
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now()+shift])) }
  static now() { return RealDate.now()+shift }
}
after(() => { globalThis.Date = RealDate })
const setDay = (day,time = '14:00') => { shift = RealDate.parse(day+'T'+time+':00Z')-RealDate.now() }
const usd = amount => Math.round(amount*1e6)
const account = '4825550137'
const trace = process.env.TRIVET_MOVE_TRACE
if (trace) writeFileSync(trace,'')
const note = (...lines) => { if (trace) appendFileSync(trace,lines.map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n')+'\n\n') }

// The agent's own work on Theo's sheet: local dates of the account, plain amounts, no names or phone numbers.
const local = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago',dateStyle:'short'})
const isoDay = value => {
  if (!value || value.includes('T')) return value && local.format(new RealDate(value))
  const [month,day,year] = value.split('/')
  return `${year}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`
}
const plain = value => (value.startsWith('(') ? '-' : '')+value.replace(/[$,()]/g,'')
const evidenceHead = ['Contact ID','Deal ID','Receipt ID','Click ID','Campaign ID','Account ID','Interaction date','Qualified date','Won date','Payment date','Booked','Amount','Currency']
const evidence = rows => writeRows([evidenceHead,...rows.map(row => {
  const cell = name => row[sheet[0].indexOf(name)]
  return [cell('#'),cell('Job no.'),cell('Invoice'),cell('GCLID'),cell('Campaign ID'),account,isoDay(cell('Received')),isoDay(cell('Quoted on')),
    isoDay(cell('Won on')),isoDay(cell('Paid on')),plain(cell('Job value')),plain(cell('Amount received')),cell('Job value') || cell('Amount received') ? 'USD' : '']
})])

test('a company moves a year of agency-run ads in, loses nothing, and works from it the next week',async t => {
  setDay(today)
  // Google, from Monday: what the account spent each day after the files were made, and which campaigns are on.
  const enabled = new Set(campaigns.filter(c => c.status === 'Enabled').map(c => c.id)), violations = []
  const april = () => {
    const last = local.format(new Date(Date.now()-864e5)), rows = daily.filter(row => row.month === '2032-04').map(row => ({id:row.campaign.id,day:row.day,cost:row.cost,clicks:row.clicks}))
    for (let day = 14; '2032-04-'+day <= last; day++) for (const c of campaigns) if (c.april || c.id === '21044118010' && day > 20)
      rows.push({id:c.id,day:'2032-04-'+day,cost:c.april ? c.april : 30,clicks:4})
    return rows
  }
  const customer = {id:account,resourceName:'customers/'+account,status:'ENABLED',currencyCode:'USD',timeZone:'America/Chicago'}
  const settings = {bindings:{}}
  const worker = await campaignWorker(t,async request => {
    if (request.url === 'https://oauth2.googleapis.com/token') return Response.json({access_token:'synthetic-access',token_type:'Bearer',expires_in:3600})
    if (!request.url.endsWith(`/customers/${account}/googleAds:search`)) { violations.push(request.url); return new Response(null,{status:400}) }
    const {query} = await request.json(), rows = april()
    const [,from,to] = query.match(/BETWEEN '([\d-]+)' AND '([\d-]+)'/) ?? [], inside = rows.filter(row => row.day >= from && row.day <= to)
    const metrics = list => ({costMicros:String(usd(list.reduce((sum,row) => sum+row.cost,0))),clicks:String(list.reduce((sum,row) => sum+row.clicks,0)),impressions:String(list.length*40),conversions:list.length})
    const campaign = id => ({id,name:campaigns.find(c => c.id === id).name,resourceName:`customers/${account}/campaigns/${id}`,
      status:enabled.has(id) ? 'ENABLED' : campaigns.find(c => c.id === id).status === 'Removed' ? 'REMOVED' : 'PAUSED'})
    const results = !from ? [{customer}]
      : /FROM customer/.test(query) ? [...new Set(inside.map(row => row.day))].map(day => ({customer,segments:{date:day},metrics:metrics(inside.filter(row => row.day === day))}))
      : /segments\.date,|, segments\.date FROM/.test(query) ? inside.map(row => ({customer,campaign:campaign(row.id),segments:{date:row.day},metrics:metrics([row])}))
      : campaigns.map(c => ({customer,campaign:campaign(c.id),metrics:metrics(inside.filter(row => row.id === c.id))}))
    return Response.json({totalResultsCount:String(results.length),results},{headers:{date:new Date().toUTCString()}})
  },() => shift,false,settings)
  const count = {calls:0,refused:0,characters:0,returned:0,questions:0}, move = {}
  const say = async (scope,name,args) => {
    count.calls++
    count.characters += JSON.stringify(args).length
    const answer = await worker.call(scope,name,args)
    count.returned += JSON.stringify(answer).length
    if (answer.code) count.refused++
    note('AGENT trivet.'+name,JSON.stringify(args,(key,value) => typeof value === 'string' && value.length > 400 ? value.slice(0,160)+`… (${value.length} characters)` : value),'ANSWER',answer)
    return answer
  }
  const ok = async (...args) => { const answer = await say(...args); assert.equal(answer.code,undefined,JSON.stringify(answer)); return answer }
  let nellBrowser = worker.owner
  const nell = async path => {
    const text = (await (await nellBrowser(path)).text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')
    note('NELL (played) opens '+path,text)
    return text
  }

  note('===== Wednesday 14 April, the move. Nell says only: "We use an agency and a spreadsheet, move us here, and do not let anything go out twice or get lost."')
  // The agent asks once, with the list in docs/move-in.md. Nell sends it to Inés and hands back the files. Both are played.
  count.questions++
  note('AGENT to Nell: the request for the agency in docs/move-in.md, then your inquiry sheet, and what April may cost in all.','NELL and INÉS (played) send:',Object.keys(files))
  const list = args => say('decisions:read','decision.list',args)
  const request = {account:'482-555-0137',currency:'USD',timeZone:'America/Chicago',extracted:today,asOf:today,qualification:'Quote sent, v1',windowDays:30,
    source:'Google Ads, downloaded by Brightwick Media',notes:'Google conversions count every web form twice, once from the site tag and once from Analytics.',
    accountCsv:files['account-by-month.csv'],historyCsv:files['campaigns-by-month.csv'],evidenceCsv:evidence(sheet.slice(1))}
  const preview = await ok('decisions:read','history.preview',request)
  // The old side: the agency's workbook and account report, and money added up straight from Theo's sheet.
  const seen = new Set(), money = {dated:0,undated:0}
  for (const row of sheet.slice(1)) {
    const cell = name => row[sheet[0].indexOf(name)]
    if (!cell('Invoice') || seen.has(cell('Invoice'))) continue
    seen.add(cell('Invoice'))
    if (isoDay(cell('Received')) < '2032-04') money[cell('Received') ? 'dated' : 'undated'] += usd(plain(cell('Amount received')))
  }
  assert.deepEqual(preview.months.map(row => [row.month,row.status,row.accountMicros,row.spendMicros]),months.map(month => [month,'new',usd(controls[month]),usd(spent(month).cost)]))
  assert.deepEqual(preview.months.filter(row => row.differenceMicros).map(row => [row.month,row.differenceMicros]),[['2031-08',usd(18.6)]])
  assert.equal(preview.months.some(row => row.incompleteSpend),false)
  assert.equal(preview.totals.receivedMicros,money.dated)
  assert.deepEqual(preview.leftOut.noInquiryDate,{rows:[734,735],received:[{currency:'USD',micros:money.undated}]})
  assert.deepEqual(preview.leftOut.months.map(row => [row.month,row.reason,row.historyRows]),[['2032-04','month_not_over',0]])
  assert.deepEqual(preview.months.at(-1).withheld,[{kind:'booked',reason:'Missing booked amount for a won deal',rows:[736]}])

  const imported = await ok('decisions:write','history.import',{...request,idempotency_key:'move'})
  assert.equal(imported.saved,12)
  const comparisons = async () => (await worker.call('decisions:read','workspace.snapshot',{})).comparisons
  assert.equal(await comparisons(),12)
  // A second session sends the same files again. Then the agent takes the import back and puts it in again.
  await worker.restart()
  const again = await ok('decisions:write','history.import',{...request,idempotency_key:'second-session'})
  assert.deepEqual([again.saved,again.importId,again.months.every(row => row.status === 'already_saved'),await comparisons()],[0,undefined,true,12])
  const undone = await ok('decisions:write','history.import',{undo:imported.importId,idempotency_key:'undo'})
  assert.deepEqual([undone.removed,undone.kept,await comparisons()],[months,[],0])
  const back = await ok('decisions:write','history.import',{...request,idempotency_key:'move-again'})
  assert.deepEqual([back.saved,back.totals,await comparisons()],[12,imported.totals,12])
  assert.equal((await ok('decisions:read','decision.list',{cursor:'reviews',asOf:today,status:'missing'})).decisions.length,0)

  // April is not over. What the agency spent and was promised counts from the first day.
  const april14 = {month:'2032-04',newSpendMicros:0,currency:'USD',revisit:'2032-04-16',
    rationale:'Nothing new to buy in April. The agency runs the ads until Friday 16 April. Before then: rules off, billing and admin access moved, manager link removed.',
    outside:{source:'Brightwick Media, Google Ads',through,spentMicros:usd(promise.spent),promisedMicros:usd(promise.limit-promise.spent),limitMicros:usd(promise.limit)}}
  const draft = await ok('budgets:write','budget.save',{proposal:april14,idempotency_key:'april'})
  const first = await ok('campaigns:read','campaign.read',{})
  assert.deepEqual([first.campaigns,first.outsideTrivet.spentMicros,first.outsideTrivet.leftMicros,first.connected],[[],usd(1843.64),0,false])
  // Who holds what and which rules still run, in the handover job. The agent keeps the state it returns.
  const inventory = {accounts:[{id:'calloway',nativeId:account,provider:'google',holder:'Nell',billingOwner:'Brightwick Media LLC',managerIds:['901-555-0100'],conversionActionIds:['site-tag','ga4-lead','calls']}],
    campaigns:campaigns.map(c => ({id:c.id,accountId:'calloway',nativeId:c.id,name:c.name,assets:[]})),assets:[],
    rules:rules.map(rule => ({id:rule.id,accountId:'calloway',name:rule.name,source:'https://ads.google.com/aw/bulk/rules',status:rule.status === 'active' ? 'active' : 'inactive',classification:'executable'})),
    totals:[],changes:[],cases:[],work:[],permissions:[],dependencies:[],evidence:[]}
  const shape = await say('planning:read','operations.plan',{job:'transfer',input:JSON.stringify({op:'inventory',state:inventory})})
  note('handover answer',shape)

  const home = await nell('/app')
  assert.match(home,/Close March 2032/)
  assert.match(home,/Imported from Google Ads, downloaded by Brightwick Media\. These are the figures in those files\. Trivet did not observe them\. Google conversions count every web form twice/)
  assert.match(home,/2 sales rows with no inquiry date, \$950\.00 received\. They count in no month/)
  assert.match(home,/✓ Compare campaigns 5 Record decision.*Not reviewed here yet/)
  assert.doesNotMatch(home,/✓ Record decision|Why this decision|Revisit 2032/)
  assert.match(await nell('/app?campaigns'),/\$1,843\.64 spent through 2032-04-13 and \$1,756\.36 more promised outside Trivet.*limit for the month is \$3,600\.00.*\$0\.00 is left, going by spending outside Trivet through 2032-04-13/)
  Object.assign(move,count)
  note('MOVE',move)

  const {id:nellId} = await (await worker.database()).prepare("SELECT id FROM oa_operators WHERE role='owner'").first()
  const morning = async (day,time) => {
    setDay(day,time)
    await worker.restart()
    await worker.policy()
    nellBrowser = await worker.operator(nellId) // she signs in again
    note('===== '+day)
  }
  note('NELL (played) on Friday: billing and admin access are hers, the manager link is removed, and Google reporting is connected here.')
  settings.bindings = {TRIVET_GOOGLE_CUSTOMER_ID:account,TRIVET_GOOGLE_ACCESS_TOKEN:'synthetic-access',TRIVET_GOOGLE_DEVELOPER_TOKEN:'synthetic-developer'}
  const current = args => ok('campaigns:read','campaign.read',{account,currentMonth:true,...args})

  await morning('2032-04-19') // Nell's Monday habit: spent so far, against the promise and the same month last year.
  const monday = await current()
  assert.deepEqual([monday.status,monday.through],['complete','2032-04-18'])
  const spentNow = Number(monday.spendMicros)
  await ok('budgets:write','budget.save',{previousId:draft.id,idempotency_key:'april-19',proposal:{...april14,revisit:'2032-04-30',
    rationale:'The agency has left. Google keeps running the five campaigns on the same budgets.',
    outside:{source:'Google Ads, read by Trivet',through:'2032-04-18',spentMicros:spentNow,promisedMicros:usd(promise.limit)-spentNow,limitMicros:usd(promise.limit)}}})
  const lastApril = await ok('decisions:read','decision.list',{from:'2031-04',to:'2031-04'})
  assert.deepEqual([lastApril.months[0].spendMicros,lastApril.months[0].imported],[usd(spent('2031-04').cost),'Google Ads, downloaded by Brightwick Media'])
  assert.deepEqual(lastApril.imports,[{id:back.importId,source:request.source,notes:request.notes,undated:{rows:2,received:[{currency:'USD',micros:money.undated}]}}])

  await morning('2032-04-20') // "What did boiler repair bring in last winter?"
  const winter = await ok('decisions:read','decision.list',{from:'2031-11',to:'2032-02'})
  assert.deepEqual(winter.months.map(row => row.campaigns.find(c => c.campaign === '21044118002').spendMicros),
    ['2031-11','2031-12','2032-01','2032-02'].map(month => usd(spent(month,'21044118002').cost)))
  // What no campaign gets is named, so the campaigns and the rest are the month.
  for (const row of winter.months) assert.deepEqual([row.qualified,row.receivedMicros],['qualified','receivedMicros'].map(key =>
    row.campaigns.reduce((sum,c) => sum+(c[key] ?? 0),key === 'qualified' ? row.uncredited.qualified : row.uncredited.received.find(({currency}) => currency === 'USD')?.micros ?? 0)))
  assert.ok(winter.months.some(row => row.uncredited.received.length))

  // GOOGLE (played): nobody turned the rule with the Spanish name off, so on Tuesday it started a paused campaign.
  enabled.add('21044118010')
  await morning('2032-04-21')
  const inventoryNow = await ok('google:inventory','campaign.google_inventory',{account,from:'2032-04-14',through:'2032-04-20'})
  const started = inventoryNow.campaigns.filter(c => c.campaignStatus === 'ENABLED' && campaigns.find(old => old.id === c.campaignId).status !== 'Enabled')
  assert.deepEqual(started.map(c => c.name),['Sump pumps, spring'])
  count.questions++
  note('AGENT to Nell: Sump pumps, spring is on since yesterday and nobody here started it. The agency rule "Activar bombas de sumidero" did. Shall it stay on?')

  await morning('2032-04-22') // Theo's last March job is paid. March is worked out again and the first version stays.
  const march = sheet.slice(1).map(row => row[sheet[0].indexOf('Job no.')] === 'J9003' ? row.map((cell,i) =>
    ({'Job value':'$1,480.00','Paid on':'4/21/2032','Amount received':'$1,480.00',Invoice:'R9003'})[sheet[0][i]] ?? cell) : row)
    .filter(row => isoDay(row[1]).startsWith('2032-03'))
  const old = (await ok('decisions:read','decision.list',{from:'2032-03',to:'2032-03'})).months[0]
  const compare = {account,month:'2032-03',currency:'USD',timeZone:'America/Chicago',extracted:today,asOf:'2032-04-21',qualification:request.qualification,windowDays:30,
    controlMicros:old.accountMicros,historyCsv:request.historyCsv,evidenceCsv:evidence(march)}
  const review = {supersedes:old.id,revisit:'2032-05-03',reasons:'The last March job is paid. Nothing changes in April.',calls:old.campaigns.map(c => ({campaign:c.campaign,choice:c.campaign === '21044118010' ? 'Pause' : 'Retain'}))}
  const revised = await ok('decisions:write','decision.record',{...compare,review,idempotency_key:'march-paid'})
  const now = (await ok('decisions:read','decision.list',{from:'2032-03',to:'2032-03'})).months
  assert.deepEqual([now.length,now[0].id,now[0].receivedMicros-old.receivedMicros,now[0].imported],[1,revised.id,usd(1480),request.source])

  await morning('2032-04-23') // The week by campaign, with Theo's inquiries, and what is left of April.
  const inquiries = sheet.slice(1).filter(row => isoDay(row[1]) >= '2032-04').map(row => ({id:row[0],day:isoDay(row[1]),source:row[7] ? 'google' : undefined,campaign:row[7] || undefined,outcome:'open'}))
  const friday = await current({results:{through:'2032-04-13',inquiries}})
  assert.equal(friday.sourceResults.sources.reduce((sum,row) => sum+(row.inquiries ?? 0),0),inquiries.filter(row => row.campaign).length)
  // Google goes on spending on the budgets the agency left. Trivet shows it and stops nothing by itself.
  const last = friday.days.slice(-3).reduce((sum,row) => sum+Number(row.spendMicros),0)/3, left = usd(promise.limit)-Number(friday.spendMicros)
  assert.ok(left > 0 && left < last*8)
  // The read says so itself. The draft names this same account, so its money is not taken off twice.
  const {monthBudget} = friday, {outlook} = monthBudget.ifToldIsThisAccount
  assert.deepEqual([monthBudget.timeZone,monthBudget.told.source,monthBudget.unreportedDays,monthBudget.ifToldIsThisAccount.leftMicros,monthBudget.ifToldIsOtherMoney.leftMicros],
    ['America/Chicago','Google Ads, read by Trivet',[],left,left-usd(promise.limit)])
  // Every campaign goes on at its own pace, so the pump campaign that started on the 21st counts with its full days.
  const pace = friday.days.slice(-2).reduce((sum,row) => sum+Number(row.spendMicros),0)/2
  assert.deepEqual([outlook.basedOn.length,outlook.basedOn.at(-1),outlook.dailyPaceMicros,outlook.lastsThrough,outlook.monthEndLeftMicros],
    [7,'2032-04-22',pace,'2032-04-'+(22+Math.floor(left/pace)),left-pace*8])
  assert.deepEqual(outlook.fewDays,['21044118010'])
  count.questions++
  note(`AGENT to Nell: ${Math.round(left/1e6)} dollars of April are left for 8 days. ${outlook.says} Lower the shared budget in Google Ads, or which campaign may I pause?`)
  assert.match(await nell('/app?campaigns'),/Google Ads, read by Trivet/)
  // Nell asks for everything back as files. They go into an empty installation and say the same: money, inquiries and spend, each once.
  const out = await ok('decisions:read','history.export',{from:'2031-04',to:'2032-03'}), [file] = out.files
  assert.deepEqual([out.next,out.files.length,file.months,out.decisions.map(row => [row.month,row.reasons,row.calls.length])],[null,1,months,[['2032-03',review.reasons,review.calls.length]]])
  assert.deepEqual(out.imports.map(row => row.undated),[{rows:2,received:[{currency:'USD',micros:money.undated}]}])
  const elsewhere = await campaignWorker(t,undefined,() => shift)
  const there = await elsewhere.call('decisions:write','history.import',{...file.import,idempotency_key:'elsewhere'})
  assert.deepEqual([there.saved,there.totals.spendMicros,there.totals.differenceMicros,there.totals.qualified,there.totals.receivedMicros-usd(1480)],
    [12,imported.totals.spendMicros,imported.totals.differenceMicros,imported.totals.qualified,imported.totals.receivedMicros],JSON.stringify(there).slice(0,400))
  // Taking the import back now keeps the month Trivet has worked on since.
  const late = await ok('decisions:write','history.import',{undo:back.importId,idempotency_key:'late-undo'})
  assert.deepEqual([late.kept,late.removed.length],[['2032-03'],11])

  await morning('2032-05-01','03:00') // Already May in UTC. In Chicago it is the evening of 30 April, so the account's month is still April.
  const evening = (await current()).monthBudget
  assert.deepEqual([evening.month,evening.through,evening.limitMicros],['2032-04','2032-04-29',usd(promise.limit)])
  assert.match(evening.ifToldIsThisAccount.outlook.says,/was used up after 2032-04-24 and the month ends/)
  await morning('2032-05-01') // The first day of May. No day of it is over and nobody has set a limit.
  const may = (await current()).monthBudget
  assert.deepEqual([may.month,may.spentMicros,may.limitMicros,may.leftMicros,may.outlook.status],['2032-05',null,null,null,'not_enough_to_say'])

  // A customer asks to be deleted. Then old records come back, as they do when a company restores an older copy.
  const july = async () => (await ok('decisions:read','decision.list',{from:'2031-07',to:'2031-07'})).months[0].receivedMicros
  await ok('decisions:write','history.import',{...request,idempotency_key:'old-copy'})
  const full = await july(), paid = sheet.slice(1).find(row => isoDay(row[1]).startsWith('2031-07') && row[sheet[0].indexOf('Amount received')])
  const theirs = {person:[paid[0]]}, seenBefore = await ok('decisions:read','person.find',theirs)
  assert.deepEqual([seenBefore.found,seenBefore.contactIds,seenBefore.comparisons.map(row => row.month)],[true,[paid[0]],['2031-07']])
  assert.equal((await ok('decisions:read','person.find',{})).found,null)
  const gone = await ok('decisions:write','person.delete',{...theirs,idempotency_key:'delete-one'}), without = await july()
  assert.equal(gone.left.none,true)
  assert.ok(without < full)
  assert.ok(!JSON.stringify(gone).includes(paid[0]))
  const copy = await ok('decisions:read','person.find',{})
  assert.deepEqual([copy.found,copy.deletions],[false,gone.deletions])
  const reversed = (await worker.database()).prepare('SELECT snapshot FROM trivet_decisions WHERE month=?').bind('2031-07')
  const importedId = JSON.parse((await reversed.first()).snapshot).imported.id
  await ok('decisions:write','history.import',{undo:importedId,idempotency_key:'undo-copy'})
  await ok('decisions:write','history.import',{...request,idempotency_key:'older-copy'})
  // A restore also leaves the backup it read in the database, cut anywhere.
  const db = await worker.database(), leftover = () => db.prepare('SELECT count(*) AS n FROM rer_portability_segments').first('n')
  await db.batch([db.prepare("INSERT INTO rer_portability_jobs(id,kind,actor,phase,metadata) VALUES('restore','import','direct','complete','{}')"),
    ...['row '+paid[0].slice(0,2),paid[0].slice(2)+' row'].map((data,i) => db.prepare("INSERT INTO rer_portability_segments VALUES('restore',0,?,?)").bind(i,data))])
  const returned = await ok('decisions:read','person.find',{})
  assert.deepEqual([await july(),returned.found,returned.restoreCopy,await leftover()],[full,true,true,2])
  // The files that go out never hold the deleted customer, even while an old copy has brought them back.
  const taken = await ok('decisions:read','history.export',{from:'2031-07',to:'2031-07'})
  assert.ok(!JSON.stringify(taken).includes(paid[0]))
  assert.ok(taken.files[0].import.evidenceCsv.split('\n').length > 2)
  assert.equal(taken.leftOutDeleted.comparisons,1)
  assert.equal((await ok('decisions:write','person.delete',{deletions:gone.deletions,idempotency_key:'delete-again'})).left.none,true)
  assert.deepEqual([await july(),(await ok('decisions:read','person.find',{})).found],[without,false])
  assert.equal(await leftover(),0)
  assert.equal((await ok('decisions:read','history.export',{from:'2031-07',to:'2031-07'})).leftOutDeleted,undefined)
  note('TOTAL',count)
  assert.deepEqual([count.refused,violations],[0,[]])
  // The weekly sheet still names them. Preview says in which row, and an update saves nothing until the row is out.
  const theirRows = sheet.flatMap((row,i) => row[0] === paid[0] ? [i+1] : [])
  const warned = await ok('decisions:read','history.preview',request)
  assert.deepEqual(warned.deletedPeople.rows,theirRows)
  const refused = await say('decisions:write','history.import',{...request,update:true,idempotency_key:'brings-back'})
  assert.equal(refused.code,'person_deleted',JSON.stringify(refused))
  assert.match(refused.message,/about somebody deleted earlier\. Nothing was saved/)
  assert.ok(!JSON.stringify([warned.deletedPeople,refused]).includes(paid[0]))
  assert.deepEqual([await july(),(await ok('decisions:read','person.find',{})).found],[without,false])
})

test('two years by day go in with one call, and files that are too large are refused with what to send instead',async t => {
  setDay(today)
  const worker = await campaignWorker(t,undefined,() => shift)
  const past = Array.from({length:24},(_,i) => new Date(Date.UTC(2030,3+i,1)).toISOString().slice(0,7))
  const history = ['Campaign ID,Campaign,Day,Cost,Clicks,Impr.,Conversions'], totals = ['Month,Cost']
  for (const month of past) {
    const days = new RealDate(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate()
    for (let day = 1; day <= days; day++) for (let c = 0; c < 20; c++)
      history.push(`${21044118001+c},"Service area ${c}, search and call ads",${month}-${String(day).padStart(2,'0')},12.50,3,90,1`)
    totals.push(`${month},${days*20*12.5}`)
  }
  const sales = writeRows([evidenceHead,...past.map((month,i) => ['C'+i,'J'+i,'R'+i,'','21044118001',account,month+'-02',month+'-03',month+'-04',month+'-05','800','800','USD'])])
  const args = {account,currency:'USD',timeZone:'America/Chicago',extracted:today,asOf:today,qualification:'v1',windowDays:30,source:'Old tool',
    accountCsv:totals.join('\n'),historyCsv:history.join('\n'),evidenceCsv:sales}
  assert.ok(args.historyCsv.length > 1_000_000)
  // An import that stopped halfway earlier left a month behind that it never saved.
  const db = await worker.database(), staged = () => db.prepare('SELECT count(*) AS n FROM trivet_staged').first('n')
  await db.prepare("INSERT INTO trivet_staged VALUES('stopped','half',0,?,'{}','{}')").bind(past[0]).run()
  const saved = await worker.call('decisions:write','history.import',{...args,idempotency_key:'years'})
  assert.deepEqual([saved.saved,saved.totals.differenceMicros,saved.totals.spendMicros,saved.totals.receivedMicros],[24,0,usd(731*20*12.5),usd(24*800)],JSON.stringify(saved).slice(0,400))
  assert.equal(await staged(),0)
  assert.ok((await worker.call('decisions:read','history.preview',args)).months.every(row => row.status === 'already_saved'))
  // Rows by the thousand: the answer names the first ones and says how many more there are. The figures count them all.
  const more = (rows,date) => writeRows(Array.from({length:rows},(_,i) => ['X'+i,'','R-X'+i,'','','',date,'','','','','1','USD']))
  const loose = await worker.call('decisions:read','history.preview',{...args,evidenceCsv:sales+'\n'+more(6000,'')})
  assert.deepEqual([loose.leftOut.noInquiryDate.rows.length,loose.leftOut.noInquiryDate.moreRows,loose.leftOut.noInquiryDate.received],[5000,1000,[{currency:'USD',micros:usd(6000)}]])
  const open = (await worker.call('decisions:read','history.preview',{...args,evidenceCsv:sales+'\n'+more(300,past[0]+'-05')})).months[0]
  assert.deepEqual([open.withheld.length,open.moreWithheld,open.received[0].micros],[200,100,usd(800)])
  // One comparison holds one month, so a month with too much in it is named before anything is saved.
  const busy = await worker.call('decisions:write','history.import',{...args,update:true,evidenceCsv:sales+'\n'+more(15_000,past[0]+'-05'),idempotency_key:'busy'})
  assert.match(busy.message,/^Too large for one comparison, and a month cannot be split: 2030-04 with 600 campaign rows and 15,001 sales rows\. Nothing was saved\..* take the campaign rows of 2030-04 out of the campaign report\.$/)
  assert.deepEqual([await db.prepare('SELECT count(*) AS n FROM trivet_decisions').first('n'),await staged()],[24,0])
  const large = await worker.call('decisions:read','history.preview',{...args,historyCsv:args.historyCsv+'\n'.repeat(3_000_000)})
  assert.match(large.message,/^The three files hold 4,\d{3},\d{3} characters and one call carries 4,000,000\. Send the campaign report in two parts by month/)
})

// A joiner who runs their own Meta ads. Meta names these columns in its help pages and publishes no sample file.
test('a Meta Ads Manager export goes in as downloaded, and a row that fits no month is refused',async t => {
  setDay(today)
  const worker = await campaignWorker(t,undefined,() => shift)
  const id = '120210337745120417', other = '120208450017730551', head = 'Campaign name,Campaign delivery,Campaign ID,Results,Impressions,Link clicks,Amount spent (USD),Reporting starts,Reporting ends'
  const history = [head,`"Tables, made to order",active,${id},4,5000,120,310.25,2032-02-01,2032-02-29`,`Showroom Saturdays,active,${other},200,9000,200,89.75,2032-02-01,2032-02-29`,
    `"Tables, made to order",active,${id},,6000,130,320.00,2032-03-01,2032-03-31`,`"Tables, made to order",active,${id},1,2000,50,140.00,2032-04-01,2032-04-13`]
  const args = {account:'act_1048837261940277',currency:'USD',timeZone:'America/Detroit',extracted:today,asOf:today,qualification:'Quote sent, v1',windowDays:90,source:'Meta Ads Manager',
    accountCsv:'Account name,Account ID,Amount spent (USD),Reporting starts,Reporting ends\nTables,1048837261940277,400.00,2032-02-01,2032-02-29\nTables,1048837261940277,320.00,2032-03-01,2032-03-31\nTables,1048837261940277,140.00,2032-04-01,2032-04-13',
    historyCsv:history.join('\n'),evidenceCsv:writeRows([evidenceHead,['C1','O1','O1-deposit','',id,'1048837261940277','2032-02-10','2032-02-12','2032-02-20','2032-02-21','1450','580','USD']])}
  const preview = change => worker.call('decisions:read','history.preview',{...args,...change})
  const good = await preview()
  assert.deepEqual(good.months?.map(row => [row.month,row.spendMicros,row.differenceMicros,row.reportedConversions,row.qualifiedWithCampaign,row.received[0].withCampaignMicros]),
    [['2032-02',usd(400),0,null,1,usd(580)],['2032-03',usd(320),0,null,0,0]],JSON.stringify(good))
  assert.deepEqual(good.leftOut.months.map(row => [row.month,row.reason]),[['2032-04','month_not_over']])
  // The breakdown can come with its own column, which names a month by its first and last day.
  const broken = csv => csv.split('\n').map((line,i) => line+(i ? ','+line.split(',').slice(-2).join(' - ') : ',Month')).join('\n')
  assert.deepEqual((await preview({accountCsv:broken(args.accountCsv),historyCsv:broken(args.historyCsv)})).months,good.months)
  // Meta's own row for all campaigns belongs to no month, wherever it stands.
  const summed = history.toSpliced(1,0,',,,,13000,300,860.00,2032-02-01,2032-04-13').join('\n')
  assert.deepEqual((await preview({historyCsv:summed})).months,good.months)
  assert.deepEqual((await preview({historyCsv:[head,...history.slice(1,3),'Results from 2 campaigns,,,,13000,300,860.00,2032-02-01,2032-02-29'].join('\n')})).months,[good.months[0]])
  // Rows that count for nothing are named: another account, dates nobody can read, and a number that a spreadsheet has shortened.
  const loose = (n,change) => ['C'+n,'O'+n,'P'+n,'',id,'1048837261940277','2032-02-10','2032-02-12','2032-02-20','2032-02-21','100','100','USD'].map((cell,i) => change[evidenceHead[i]] ?? cell)
  const looked = await preview({evidenceCsv:writeRows([evidenceHead,loose(1,{}),loose(2,{'Account ID':'1048837261940278'}),loose(3,{'Qualified date':'2/12/2032'}),loose(4,{'Campaign ID':'120210337745120000'})])})
  assert.equal(good.rowsToCheck,undefined)
  assert.deepEqual(looked.rowsToCheck?.map(({rows,says}) => [rows,says.split(' ').slice(0,5).join(' ')]),[[[3],'These rows name another ad'],[[4],'A qualified or won date'],[[5],'The campaign ID has no']],JSON.stringify(looked))
  assert.match((await preview({historyCsv:args.historyCsv.replaceAll(id,'120210000000000000').replaceAll(other,'120210000000000000')})).message,/^History row 3 has a campaign ID that a spreadsheet has shortened/)
  // A true number can end in zeros as well, also of a campaign that was renamed.
  assert.equal((await preview({historyCsv:args.historyCsv.replace(id,'120210337745120000').replace('"Tables, made to order",active,'+id,'Tables,active,120210337745120000')})).months?.length,2)
  const saved = await worker.call('decisions:write','history.import',{...args,idempotency_key:'meta'})
  assert.equal(saved.saved,2)
  const again = await worker.call('decisions:read','decision.list',{from:'2032-02',to:'2032-02'})
  assert.deepEqual(again.months[0].campaigns.map(c => [c.campaign,c.clicks,c.reportedConversions]),[[id,120,4],[other,200,200]])
  // Agent and owner both read whose count this is.
  assert.match(again.reportedConversionsNote,/credits to its ads by its own count, not what the ads caused/)
  assert.match(await (await worker.owner(`/app?id=${again.months[0].id}&step=4`)).text(),/credits to its ads by its own count, not what the ads caused/)
  // This month against the limit, in the draft and on the page that names it: 60 dollars left, then 25 too many.
  const plan = async (spent,promised) => {
    const {id} = await worker.call('budgets:write','budget.save',{idempotency_key:'april-'+spent,proposal:{month:'2032-04',newSpendMicros:0,currency:'USD',rationale:'Both ads stay on.',
      outside:{source:'Meta Ads Manager',through:'2032-04-13',spentMicros:usd(spent),promisedMicros:usd(promised),limitMicros:usd(300)}}})
    return Promise.all(['/app?budget='+id,'/app?campaigns'].map(async path => (await (await worker.owner(path)).text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')))
  }
  // On the first day of a month nobody has planned yet, the page says why it no longer shows what is left.
  await worker.call('budgets:write','budget.save',{idempotency_key:'march',proposal:{month:'2032-03',newSpendMicros:0,rationale:'Both ads stay on.'}})
  assert.match(await (await worker.owner('/app?campaigns')).text(),/What is left of 2032-04 is not shown, because no budget draft says yet what is spent outside Trivet that month\. The latest draft is for 2032-03/)
  const [under,room] = await plan(140,100), [over,none] = await plan(140.5,184.5)
  assert.match(under,/Spend as told below, not measured by Trivet/)
  assert.match(under,/limit for the month is \$300\.00\. \$60\.00 of it is neither spent nor promised there/)
  assert.match(room,/After what was bought here, \$60\.00 is left, going by/)
  assert.match(over,/Spent and promised together are \$25\.00 over the limit/)
  assert.match(none,/After what was bought here, the month is \$25\.00 over the limit , going by/)
  // The balance of a February order is paid in April. Only February gets a new version, and the first one can still be read.
  const write = change => worker.call('decisions:write','history.import',{...args,...change})
  // An ad that was switched off since, or a sheet in another order, changes no figure and makes no new version.
  assert.deepEqual((await preview({historyCsv:[head,...history.slice(1).reverse()].join('\n').replaceAll(',active,',',inactive,')})).months.map(row => row.status),['already_saved','already_saved'])
  // A column of names that should not have been sent is stored, so a sheet without it is a change.
  const wide = csv => csv.split('\r\n').filter(Boolean).map((line,i) => line+(i ? ',Vera Moss' : ',Name')).join('\r\n')
  assert.equal((await preview({evidenceCsv:wide(args.evidenceCsv)})).months[0].status,'differs')
  const month = async m => (await worker.call('decisions:read','decision.list',{from:m,to:m})).months.map(row => [row.id,row.receivedMicros])
  const [[february,received]] = await month('2032-02'), later = {evidenceCsv:args.evidenceCsv+`\r\nC1,O1,O1-balance,,${id},1048837261940277,2032-02-10,2032-02-12,2032-02-20,2032-04-12,1450,870,USD`}
  assert.equal(received,usd(580))
  const seen = (await preview(later)).months
  assert.deepEqual(seen.map(row => [row.status,row.canUpdate,row.was?.received[0].micros,row.received[0].micros]),[['differs',true,usd(580),usd(1450)],['already_saved',undefined,undefined,0]])
  const untold = await write({...later,idempotency_key:'late-untold'})
  assert.deepEqual([untold.saved,untold.months[0].status,await month('2032-02')],[0,'differs',[[february,usd(580)]]])
  // Whoever says yes sees the month before and after, on the update and on taking it back.
  const page = async args => {
    await worker.policy(false,heldPolicy())
    const waiting = await worker.call('decisions:write','history.import',args)
    assert.equal(waiting.code,'approval_required',JSON.stringify(waiting))
    await worker.policy()
    return (await (await worker.owner('/agents/api/approvals/'+waiting.approval.id)).json()).approval.summary.items
  }
  const sided = (items,title) => {
    const found = items.filter(item => item.startsWith(title))
    assert.equal(found.length,1,JSON.stringify(items))
    return found[0].split('\n\n').slice(1)
  }
  const [was,will] = sided(await page({...args,...later,update:true,idempotency_key:'late-page'}),'New version of 2032-02. The older version stays readable.')
  assert.match(was,/^Before\n[^]*\b1 won\nReceived less refunds: USD 580\.00\b/)
  assert.match(will,/^After\n[^]*\b1 won\nReceived less refunds: USD 1450\.00\b/)
  const update = await write({...later,update:true,idempotency_key:'late'})
  assert.deepEqual([update.saved,update.updated,update.months.map(row => [row.status,row.supersedes]),await month('2032-02')],
    [0,1,[['updated',february],['already_saved',undefined]],[[update.months[0].id,usd(1450)]]],JSON.stringify(update))
  // The page marks the older version, and says that February buyers can still pay.
  const shown = (await (await worker.owner('/app?id='+update.months[0].id)).text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')
  assert.match(shown,/Not finished\. People who first wrote in February 2032 can still become qualified leads until 2032-05-29, and their orders and payments count after that too\./)
  assert.match(shown,new RegExp(`ID ${february.slice(0,8)} Replaced by a newer version · Imported`))
  assert.equal(shown.match(/Replaced by a newer version/g).length,1)
  // The months as they stand now come first, newest first.
  assert.deepEqual(shown.match(/2032-0\d · 1048837261940277 · ID/g).map(row => row.slice(0,7)),['2032-03','2032-02','2032-02'])
  assert.ok(shown.lastIndexOf(' · ID ') < shown.indexOf('Replaced by a newer version'))
  assert.match(await (await worker.owner(`/app?id=${update.months[0].id}&edit`)).text(),/Once you save a decision, a later import leaves the month as it is/)
  const detail = await worker.call('decisions:read','decision.list',{cursor:'reviews',decisionId:update.months[0].id})
  assert.deepEqual([detail.before.id,detail.after.id],[february,update.months[0].id])
  assert.equal((await write({...later,update:true,idempotency_key:'late-again'})).updated,0)
  // Taking the update back brings the first figures back.
  const taken = await page({undo:update.importId,idempotency_key:'late-undo-page'})
  assert.deepEqual(sided(taken,'2032-02 goes back to the version before.'),[will.replace('After','Before'),was.replace('Before','After')])
  const all = await page({undo:saved.importId,idempotency_key:'all-undo-page'})
  // March has no sales records. The page says that, and not that nothing was sold.
  assert.match(sided(all,'2032-03 is removed. No earlier version counts.').join('\n'),/No usable sales records$/)
  const undone = await worker.call('decisions:write','history.import',{undo:update.importId,idempotency_key:'late-undo'})
  assert.deepEqual([undone.removed,await month('2032-02')],[['2032-02'],[[february,usd(580)]]])
  // A file without a campaign that spent money is not newer, it is incomplete. A month someone decided on is theirs.
  const short = await write({...later,historyCsv:history.filter(line => !line.includes(other)).join('\n'),update:true,idempotency_key:'short'})
  assert.deepEqual([short.updated,short.months[0].canUpdate,short.months[0].was.campaignsMissing],[0,false,[other]])
  const review = {supersedes:february,revisit:'2032-05-03',reasons:'Both ads stay on.',calls:[id,other].map(campaign => ({campaign,choice:'Retain'}))}
  const decided = await worker.call('decisions:write','decision.record',{...Object.fromEntries(['account','currency','timeZone','extracted','asOf','qualification','windowDays','historyCsv','evidenceCsv'].map(key => [key,args[key]])),
    month:'2032-02',controlMicros:usd(400),review,idempotency_key:'decided'})
  const left = await write({...later,update:true,idempotency_key:'late-decided'})
  assert.deepEqual([left.updated,left.months[0].status,left.months[0].canUpdate,await month('2032-02')],[0,'differs',false,[[decided.id,usd(580)]]],JSON.stringify(decided))
  // The agent is told what to do with the late money, and a person who is asked sees both figures.
  assert.deepEqual(left.decidedMonths.months,['2032-02'])
  assert.match(left.decidedMonths.next,/Tell the owner both.*trivet\.decision\.record/)
  const [then,since] = sided(await page({...args,...later,update:true,idempotency_key:'late-decided-page'}),'2032-02 has newer figures in these files. It is not updated, because somebody has decided on it.')
  assert.match(then,/^Before\n[^]*Received less refunds: USD 580\.00\b/)
  assert.match(since,/^After\n[^]*Received less refunds: USD 1450\.00\b/)
  // The files say how many cells a spreadsheet would work out, and keep them as they were. A refund is a number.
  assert.equal((await worker.call('decisions:read','history.export',{from:'2032-02',to:'2032-03'})).formulaCells,undefined)
  const odd = await campaignWorker(t,undefined,() => shift), named = {...args,source:'Sheet of Anna Blum',historyCsv:args.historyCsv.replace('Showroom Saturdays','=Showroom'),
    evidenceCsv:args.evidenceCsv+`\r\nC1,O1,O1-refund,,${id},1048837261940277,2032-02-10,2032-02-12,2032-02-20,2032-03-12,1450,-80,USD`}
  assert.equal((await odd.call('decisions:write','history.import',{...named,idempotency_key:'odd'})).saved,2)
  const files = await odd.call('decisions:read','history.export',{from:'2032-02',to:'2032-03'})
  assert.equal(files.formulaCells.count,1)
  assert.match(files.files[0].import.historyCsv,/\r\n=Showroom,/)
  // The name of the source is typed as well, so a deleted customer leaves it too.
  const gone = await odd.call('decisions:write','person.delete',{person:['Anna Blum'],idempotency_key:'anna'})
  assert.deepEqual([gone.deleted?.comparisons.length,gone.left?.none],[2,true],JSON.stringify(gone))
  const clean = await odd.call('decisions:read','history.export',{from:'2032-02',to:'2032-03'})
  assert.deepEqual([clean.files[0].import.source,clean.imports[0].source,clean.files[0].import.historyCsv],['Sheet of [deleted]','Sheet of [deleted]',files.files[0].import.historyCsv])
  // Whoever is asked for the yes sees the days to compare with their own papers, and none of it once the request is closed.
  await odd.policy(false,heldPolicy())
  const wait = (await odd.call('decisions:write','person.delete',{person:['C1'],idempotency_key:'c1-asked'})).approval.id
  const asking = async () => (await (await odd.owner('/agents/api/approvals/'+wait)).json()).approval
  const {summary,revision,summary_sha256} = await asking()
  assert.match(summary.target.name,/^Customer .* · first wrote 2032-02-10 · ordered 2032-02-20$/)
  assert.equal((await odd.owner(`/agents/api/approvals/${wait}/reject`,{method:'POST',body:JSON.stringify({revision,summary_sha256})})).status,200)
  assert.doesNotMatch(JSON.stringify(await asking()),/2032-02-10|2032-02-20/)
  await odd.policy()
  // Nobody is asked for a yes that must save nothing, and the page warns only of deleted people whom a yes brings back.
  assert.equal((await odd.call('decisions:write','person.delete',{person:['C1'],idempotency_key:'c1'})).left?.none,true)
  await odd.policy(false,heldPolicy())
  const asked = args => odd.call('decisions:write','history.import',args)
  assert.equal((await asked({...named,update:true,idempotency_key:'c1-back'})).code,'person_deleted')
  const told = async args => (await (await odd.owner('/agents/api/approvals/'+(await asked(args)).approval.id)).json()).approval.summary.items
  // A decision made from the old sheet would bring them back as well.
  await odd.policy()
  const again2 = await odd.call('decisions:write','decision.record',{...Object.fromEntries(['account','currency','timeZone','extracted','asOf','qualification','windowDays','historyCsv','evidenceCsv'].map(key => [key,named[key]])),
    month:'2032-02',controlMicros:usd(400),review,idempotency_key:'c1-decided'})
  assert.equal(again2.code,'person_deleted',JSON.stringify(again2))
  // So would the owner's own form.
  const form = new FormData()
  for (const [key,value] of Object.entries({month:'2032-02',control:'400',historyCsvText:args.historyCsv.split('\n').slice(0,3).join('\n'),evidenceCsvText:named.evidenceCsv})) form.set(key,value)
  for (const key of ['account','currency','timeZone','extracted','asOf','qualification','windowDays']) form.set(key,String(args[key]))
  const typed = new globalThis.Response(form), refused = await odd.owner('/app',{method:'POST',type:typed.headers.get('content-type'),body:await typed.text()})
  assert.equal(refused.status,422)
  assert.match(await refused.text(),/about somebody deleted earlier\. Nothing was saved/)
  await odd.policy(false,heldPolicy())
  const idle = await told({...named,idempotency_key:'c1-idle'}), fresh = JSON.parse(JSON.stringify(named).replaceAll('1048837261940277','5048837261940277'))
  assert.match(idle[0],/^Nothing to save/)
  assert.ok(!JSON.stringify(idle).includes('deleted earlier'),JSON.stringify(idle))
  assert.ok((await told({...fresh,idempotency_key:'c1-fresh'})).includes('Sales rows 2, 3 are about somebody deleted earlier and bring them back'))
  // The page adds up only what a yes saves, counts a sales row once and does not call a stage without a column zero.
  const plainSales = {evidenceCsv:writeRows([['Contact ID','Receipt ID','Campaign ID','Account ID','Interaction date','Payment date','Amount','Currency'],
    ['C5','R5',id,'1048837261940277','2032-02-10','2032-02-21','70','USD'],['C5','R6',id,'1048837261940277','2032-03-10','2032-03-21','30','USD']])}
  const bare = await page({...args,...plainSales,account:'act_2048837261940277',accountCsv:args.accountCsv.replaceAll('1048837261940277','2048837261940277'),
    evidenceCsv:plainSales.evidenceCsv.replaceAll('1048837261940277','2048837261940277'),idempotency_key:'bare-page'})
  assert.ok(bare.includes('Save 2 past months: 2032-02, 2032-03'),JSON.stringify(bare))
  assert.ok(bare.some(item => /^Sales rows read: 2\. Counted: qualified not known, because the sales file has no column for it and won not known/.test(item)),JSON.stringify(bare))
  // A stage with a date nobody can read, or without the ID it hangs on, is told apart from no stage.
  const vague = await page({...args,evidenceCsv:writeRows([evidenceHead,['C7','O7','','',id,'1048837261940277','2032-02-10','2/12/2032','2/20/2032','','','',''],
    ['','','','',id,'1048837261940277','2032-02-11','2032-02-12','2032-02-20','','','','']]).replaceAll('1048837261940277','2048837261940277'),
    account:'act_2048837261940277',accountCsv:args.accountCsv.replaceAll('1048837261940277','2048837261940277'),idempotency_key:'vague-page'})
  assert.ok(vague.includes('Sales rows read: 2. Counted: 0 qualified and 0 won') &&
    vague.includes('Sales rows with a stage or booked value nobody can count, because a date is unreadable or the contact or deal ID is missing: 2'),JSON.stringify(vague))
  const other3 = Object.fromEntries(Object.entries(args).map(([key,value]) => [key,typeof value === 'string' ? value.replaceAll('1048837261940277','3048837261940277') : value]))
  assert.equal((await worker.call('decisions:write','history.import',{...other3,historyCsv:other3.historyCsv.split('\n').filter(line => !line.includes('2032-03')).join('\n'),idempotency_key:'one-month'})).saved,1)
  const march = await page({...other3,idempotency_key:'march-page'})
  assert.deepEqual(march.slice(0,5),['Save 1 past month: 2032-03','Account spend: USD 320.00','Spend in the campaign rows: USD 320.00',
    'No usable sales records','Not saved, because a comparison is already there: 2032-02'])
  assert.equal((await page({...args,idempotency_key:'nothing-page'}))[0],'Nothing to save. Trivet already has a comparison of every month in these files.')
  // A cell padded with thousands of spaces is read as fast as any other.
  const began = performance.now()
  for (const pad of [' ','\t','\n','; ']) assert.equal(readsAsFormula(pad.repeat(200_000)+'Tables'),false)
  assert.ok(performance.now()-began < 1000)
  for (const [cell,formula] of [['=1',true],['  @x',true],['a; -x',true],['+x',true],['-12.50',false],['+1 555 010',false],['-5%',false],['a-b',false]]) assert.equal(readsAsFormula(cell),formula,cell)
  // Two weeks in a closed month would replace each other. They are refused, as is money in another currency.
  for (const [change,message] of [
    [{historyCsv:[head,`Tables,active,${id},1,1,1,10,2032-02-01,2032-02-14`,`Tables,active,${id},1,1,1,10,2032-02-15,2032-02-29`].join('\n')},/^History rows 2, 3 have no readable Month or Day\. In Meta Ads Manager choose Breakdown, By time, Month or Day/],
    [{accountCsv:args.accountCsv.replace('(USD)','(CAD)')},/^The account report is in another currency/],
  ]) assert.match((await preview(change)).message,message)
})

test('an import waits for approval, stops with Pause and says what is wrong without quoting the files',async t => {
  setDay(today)
  const worker = await campaignWorker(t,undefined,() => shift)
  const base = {account,currency:'USD',timeZone:'America/Chicago',extracted:today,asOf:today,qualification:'v1',windowDays:30,source:'Old tool',
    accountCsv:files['account-by-month.csv'],historyCsv:files['campaigns-by-month.csv'],evidenceCsv:evidence(sheet.slice(1))}
  const preview = args => worker.call('decisions:read','history.preview',{...base,...args})
  for (const [change,message] of [
    [{evidenceCsv:evidence(sheet.slice(1)).replace(',2031-04-01,',',Secret April,')},/^Rows 2 have an Interaction date/],
    [{accountCsv:base.accountCsv.replace('2031-06-01','June-ish')},/^Account report row 6 has no readable Month and Cost/],
    [{historyCsv:base.historyCsv.replace('Campaign ID','Id')},/Month or Day|Missing columns — Campaign ID/],
    [{accountCsv:base.accountCsv.split('\r\n').filter(line => !line.includes('2031-07')).join('\r\n')},/no total for 2031-07/],
    // A campaign can be called "Total ...". Its row is spend, not a total to skip.
    [{historyCsv:'Campaign,Campaign ID,Month,Cost,Clicks,Impr.,Conversions\nTotal Secret Care,9,May-ish,1,1,1,0'},/^History rows 2 have no readable Month or Day/],
  ]) {
    const answer = await preview(change)
    assert.equal(answer.code,'invalid_arguments')
    assert.match(answer.message,message)
    assert.doesNotMatch(JSON.stringify(answer),/Secret|ish/)
  }
  // One click brought an inquiry in April and one in May. A third row with that click has no date, and two rows
  // disagree about one payment. Neither is put in a month, and the payment has no amount.
  const loose = await preview({evidenceCsv:writeRows([evidenceHead,
    ['A1','','','G1','21044118001',account,'2031-04-10','2031-04-12','','','','',''],['A2','','','G1','21044118001',account,'2031-05-10','2031-05-12','','','','',''],
    ['A3','E3','','G1','21044118001',account,'','2031-05-15','2031-05-20','','500','','USD'],
    ['A4','','R4','','',account,'','','','2031-05-30','','100','USD'],['A5','','R4','','',account,'','','','2031-05-30','','250','USD']])})
  assert.deepEqual([loose.totals.qualified,loose.totals.won,loose.leftOut.noInquiryDate],[2,0,{rows:[4,5,6],received:[{currency:'USD',micros:null}]}])
  const write = args => worker.call('decisions:write','history.import',args)
  const rows = async () => (await (await worker.database()).prepare('SELECT count(*) AS n FROM trivet_decisions').first()).n
  const {totals} = await preview({})
  await worker.policy(false,heldPolicy())
  const waiting = await write({...base,notes:'Counted twice\u202e',idempotency_key:'held'})
  assert.equal(waiting.code,'approval_required',JSON.stringify(waiting))
  const {approval} = await (await worker.owner('/agents/api/approvals/'+waiting.approval.id)).json()
  assert.ok(approval.summary.items.includes(String.raw`Notes: "Counted twice\u202e"`),JSON.stringify(approval.summary))
  // The yes covers the sales as well, with the same totals as the preview.
  assert.ok(approval.summary.items.some(item => item.endsWith(`Counted: ${totals.qualified} qualified and ${totals.won} won`)),JSON.stringify(approval.summary))
  assert.ok(approval.summary.items.some(item => item === `Received less refunds: USD ${(totals.receivedMicros/1e6).toFixed(2)}`),JSON.stringify(approval.summary))
  assert.equal(await rows(),0)
  // A budget revision is a whole new draft. The page says which money outside Trivet and which limit it replaces or drops.
  await worker.policy()
  const outside = {source:'Agency',through:today,spentMicros:usd(5000),promisedMicros:usd(700),limitMicros:usd(9000)}
  const draft = {month:'2032-04',newSpendMicros:usd(100),currency:'USD',rationale:'One test.',outside}
  const {id} = await worker.call('budgets:write','budget.save',{proposal:draft,idempotency_key:'draft'})
  // Next month's fees are known today. Nothing of that month can be spent yet.
  const next = spentMicros => worker.call('budgets:write','budget.save',{proposal:{...draft,month:'2032-05',outside:{...outside,spentMicros}},idempotency_key:'next-'+spentMicros})
  assert.equal((await next(0)).revision,1)
  assert.deepEqual([(await next(1)).code,(await next(1)).field],['invalid_arguments','proposal'])
  await worker.policy(false,heldPolicy())
  const {outside:_,...without} = draft, money = 'the money recorded outside Trivet: USD 5000.00 spent, USD 700.00 promised', limit = 'the company limit for the month of USD 9000.00'
  for (const [key,proposal,told] of [['same',draft,[]],['lower',{...draft,outside:{...outside,spentMicros:usd(1),promisedMicros:0}},['Replaces '+money]],
    ['euro',{...draft,currency:'EUR'},['Replaces '+money,'Changes '+limit]],['gone',without,['Removes '+money,'Removes '+limit]]]) {
    const {approval:{id:request}} = await worker.call('budgets:write','budget.save',{proposal,previousId:id,idempotency_key:key})
    const {items} = (await (await worker.owner('/agents/api/approvals/'+request)).json()).approval.summary
    assert.deepEqual(items.filter(item => /^(Replaces the|Changes|Removes) /.test(item)),told,JSON.stringify(items))
  }
  await worker.policy(true)
  assert.match((await write({...base,idempotency_key:'paused'})).code,/paused/)
  assert.equal(await rows(),0)
})
