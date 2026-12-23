// A manager checks what each paid source brought back before spending more, through the signed /mcp door
// of the built Worker. Only the ad networks are simulated.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { held, hold } from './campaign-review.mjs'
import { campaignWorker, Response } from './campaign-worker.mjs'

const usd = amount => amount * 1e6
const line = (currency,spend,contribution,difference) => ({currency,spendMicros:spend,contributionMicros:contribution,contributionLessSpendMicros:difference})

test('mid-month, cost and results by paid source, with unattributed and unknown results kept apart',async t=>{
  const {call,database} = await campaignWorker(t,req=>network.fetch(req),'2027-03-24T08:00:00.000Z',true)
  const buy = async (key,currency='USD',purchase=key) => (await call('campaigns:write','campaign.apply',{op:'create',launch:true,idempotency_key:purchase,campaign:{
    key,name:key,currency,dailyBudgetMicros:usd(100),capMicros:usd(900),audience:{locations:['US']},
    creative:{headline:'Boiler service',body:'Book a visit.',destination:'https://example.com/book'}}})).campaign
  const search = await buy('search'), social = await buy('social'), dublin = await buy('dublin','EUR')
  for (const [campaign,day,amount] of [[search,'2027-03-01',300],[search,'2027-03-09',60],[search,'2027-03-16',40],
    [social,'2027-03-02',90],[social,'2027-03-23',20],[dublin,'2027-03-10',50]])
    network.deliver(campaign.networkId,day,{spendMicros:usd(amount),clicks:4,conversions:1})
  network.setClock('2027-03-24T08:00:00.000Z','2027-03-22')
  const {source} = search
  const inquiries = [
    {id:'q1',day:'2027-03-04'},
    {id:'q2',day:'2027-03-05',source:'newsletter',campaign:'spring',outcome:'funded',contributionMicros:usd(210),currency:'USD'},
    {id:'q3',day:'2027-03-09',source,campaign:'social',outcome:'funded',contributionMicros:usd(180),currency:'USD'},
    {id:'q4',day:'2027-03-11',source,campaign:'search',outcome:'lost'},
    {id:'q5',day:'2027-03-12',source,campaign:'dublin',outcome:'funded',contributionMicros:usd(70),currency:'EUR'},
    {id:'q6',day:'2027-03-15',source,campaign:'social',outcome:'open'},
    {id:'q7',day:'2027-02-20',source,campaign:'search',outcome:'funded',contributionMicros:usd(95),currency:'USD'},
  ]
  const window = {from:'2027-03-01',to:'2027-04-01'}
  const read = (results,args=window) => call('campaigns:read','campaign.read',{...args,results})
  const answer = await read({through:'2027-03-21',inquiries})
  assert.deepEqual([answer.status,answer.rows.length],['partial',3])
  const {sourceResults:_,...spendOnly} = answer
  assert.deepEqual(await call('campaigns:read','campaign.read',window),spendOnly)
  const view = answer.sourceResults, of = (key,from=view) => from.sources.find(row=>row.campaign===key)

  // Search has cost 400 and returned nothing. Its February job stays outside this window.
  assert.deepEqual([of('search').inquiries,of('search').funded,of('search').lost,of('search').money],[1,0,1,[line('USD',usd(400),0,usd(-400))]])
  assert.deepEqual([of('social').inquiries,of('social').funded,of('social').open,of('social').money],[2,1,1,[line('USD',usd(110),usd(180),usd(70))]])
  assert.deepEqual(of('dublin').money,[line('EUR',usd(50),usd(70),usd(20))])
  assert.deepEqual(view.totals.money,[line('EUR',usd(50),usd(70),usd(20)),line('USD',usd(510),usd(180),usd(-330))])
  assert.deepEqual(view.unattributed.map(row=>[row.reason,row.source,row.campaign,row.inquiries,row.funded,row.outcomeUnknown]),
    [['no_tag',null,null,1,0,1],['tag_not_matched','newsletter','spring',1,1,0]])
  assert.deepEqual([view.outsideWindow.inquiries,view.outsideWindow.contribution],[1,[{currency:'USD',contributionMicros:usd(95)}]])
  assert.deepEqual(view.gaps,['spend_days_not_reported','results_behind_spend','inquiries_open','outcome_unknown','results_unattributed'])

  // Week by week: the first 300 went out before anything came back, and the last week's results are unknown, not zero.
  assert.deepEqual(of('search').weeks.map(week=>[week.from,week.to,week.spendStatus,week.resultsStatus,week.inquiries,week.toDate.money[0].spendMicros]),
    [['2027-03-01','2027-03-08','final','complete',0,usd(300)],['2027-03-08','2027-03-15','final','complete',1,usd(360)],
      ['2027-03-15','2027-03-22','final','complete',0,usd(400)]])
  const last = of('social').weeks.at(-1)
  assert.deepEqual([last.from,last.spendStatus,last.resultsStatus,last.inquiries,last.money],['2027-03-22','provisional','unknown',null,[line('USD',usd(20),null,null)]])

  // The open job funds with its contribution still unknown: no difference is claimed until it is known.
  const later = structuredClone(inquiries)
  Object.assign(later[5],{outcome:'funded'})
  const unknown = of('social',(await read({through:'2027-03-24',inquiries:later})).sourceResults)
  assert.deepEqual([unknown.funded,unknown.contributionUnknown,unknown.money],[2,1,[line('USD',usd(110),usd(180),null)]])

  // A won deal is refunded after its costs were paid. Sending the full set again corrects it: no longer a customer,
  // its cost still counted, and never added to what it earned before. Reopened, it is undecided and earns nothing yet.
  const corrected = async change => {
    const {contributionMicros,currency,...deal} = inquiries[2]
    const set = inquiries.map(row=>row.id==='q3' ? {...deal,...change} : row)
    return of('social',(await read({through:'2027-03-24',inquiries:set})).sourceResults)
  }
  const refunded = await corrected({outcome:'refunded',contributionMicros:usd(-120),currency:'USD'})
  assert.deepEqual([refunded.inquiries,refunded.funded,refunded.refunded,refunded.money],[2,0,1,[line('USD',usd(110),usd(-120),usd(-230))]])
  const unpriced = await corrected({outcome:'refunded'})
  assert.deepEqual([unpriced.refunded,unpriced.contributionUnknown,unpriced.money],[1,1,[line('USD',usd(110),null,null)]])
  const reopened = await corrected({outcome:'open'})
  assert.deepEqual([reopened.funded,reopened.refunded,reopened.open,reopened.money],[0,0,2,[line('USD',usd(110),0,usd(-110))]])

  // Nothing known about what search earned, or whether it earned, is null and never a zero.
  for (const outcome of ['funded',undefined]) {
    const row = of('search',(await read({through:'2027-03-24',inquiries:[{id:'s1',day:'2027-03-11',source,campaign:'search',outcome}]})).sourceResults)
    assert.deepEqual([row.inquiries,row.money],[1,[line('USD',usd(400),null,null)]])
  }
  // Spend after the network's last report is unknown, for each source and in total.
  const ahead = (await read({through:'2027-03-24',inquiries},{from:'2027-03-26',to:'2027-04-01'})).sourceResults
  assert.deepEqual([of('search',ahead).money,ahead.totals.money,ahead.gaps.includes('spend_unknown')],[[],[],true])

  // So is a finished day that is not final and that the network has sent no figure for.
  const silent = (await read({through:'2027-03-24',inquiries},{from:'2027-03-22',to:'2027-03-23'})).sourceResults
  assert.deepEqual([of('search',silent)?.money ?? [],silent.totals.money,silent.gaps.includes('spend_unknown')],[[],[],true])

  // One campaign alone still recognises the others as paid, with their spend unread. So does a failed spend read.
  const alone = (await read({through:'2027-03-24',inquiries},{...window,id:search.id})).sourceResults
  assert.deepEqual([of('social',alone).inquiries,of('social',alone).money,of('search',alone).money[0].spendMicros],[2,[line('USD',null,usd(180),null)],usd(400)])
  assert.ok(alone.gaps.includes('spend_unknown'))
  network.failNext('spend')
  const failed = await read({through:'2027-03-24',inquiries})
  assert.deepEqual([failed.status,of('search',failed.sourceResults).money,of('search',failed.sourceResults).inquiries],['read_failed',[],1])

  for (const [results,field,args] of [
    [{through:'2027-03-24',inquiries:[inquiries[0],inquiries[0]]},'results.inquiries[1].id'],
    [{through:'2027-03-24',inquiries:[{id:'x',day:'2027-03-03',outcome:'open',contributionMicros:1,currency:'USD'}]},'results.inquiries[0].contributionMicros'],
    [{through:'2027-03-24',inquiries:[{id:'x',day:'2027-03-25'}]},'results.inquiries[0].day'],
    [{through:'2027-04-24',inquiries:[]},'results.through'],
    [{through:'2027-03-24',inquiries:[]},'results',{}],
  ]) {
    const refused = await read(results,args)
    assert.deepEqual([refused.code,refused.field],['invalid_arguments',field])
  }
  assert.equal((await call('decisions:read','campaign.read',{...window,results:{through:'2027-03-24',inquiries}})).code,'insufficient_scope')

  // The read informs. It does not hold the next purchase, and no inquiry reaches the database.
  assert.equal((await buy('next')).status,'active')
  // A second campaign under the same tag: reading only one of them leaves that tag's cost incomplete.
  await buy('search','USD','search-again')
  const shared = (await read({through:'2027-03-24',inquiries},{...window,id:search.id})).sourceResults
  assert.deepEqual([of('search',shared).money,of('search',shared).weeks[0].spendStatus],[[line('USD',usd(400),0,null)],'partial'])
  assert.deepEqual(of('search',(await read({through:'2027-03-24',inquiries})).sourceResults).money,[line('USD',usd(400),0,usd(-400))])
  const db = await database()
  const {results:audits} = await db.prepare("SELECT json_extract(row,'$.classes') AS classes FROM agent_door_audit WHERE json_extract(row,'$.tool')='trivet.campaign.read'").all()
  const measured = new Set(audits.map(row=>row.classes))
  for (const facts of [{kind:'advertising',measure:1},{kind:'personal',measure:1+inquiries.length}])
    assert.ok(measured.has(JSON.stringify([{class:'sensitive',facts}])),JSON.stringify([...measured]))
  const {results:tables} = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all()
  for (const {name} of tables)
    assert.doesNotMatch(JSON.stringify((await db.prepare(`SELECT * FROM "${name}"`).all()).results),/newsletter/,name)
})

test('a first campaign is judged and stopped mid-month, with the decision and its figures saved',async t=>{
  const {call,policy,restart,database,owner} = await campaignWorker(t,req=>network.fetch(req),'2027-05-08T09:00:00.000Z',true)
  const read = args => call('campaigns:read','campaign.read',args)
  const write = (name,args) => call('campaigns:write','campaign.'+name,args)
  const buy = async key => (await write('apply',{op:'create',launch:true,idempotency_key:key,campaign:{key,name:key,currency:'USD',
    dailyBudgetMicros:usd(20),capMicros:usd(140),audience:{locations:['US']},
    creative:{headline:'Boiler service',body:'Book a visit.',destination:'https://example.com/book'}}})).campaign
  const first = await buy('first'), other = await buy('other'), {id,source} = first
  network.deliver(first.networkId,'2027-05-02',{spendMicros:usd(200)})
  network.setClock('2027-05-08T09:00:00.000Z','2027-05-06')
  const inquiries = [
    {id:'private-1',day:'2027-05-03',source,campaign:'first',outcome:'funded',contributionMicros:usd(70),currency:'EUR'},
    {id:'private-2',day:'2027-05-04',source,campaign:'first',outcome:'lost'},
    {id:'private-3',day:'2027-05-04',source,campaign:'other',outcome:'open'},
    {id:'private-4',day:'2027-05-05'}]
  const stop = {id,choice:'stop',reasons:'The cap is spent and no dollar came back.',from:'2027-05-01',to:'2027-05-08',
    results:{through:'2027-05-07',inquiries},idempotency_key:'week-1'}
  const {decision,state,providerWrites} = await write('decide',stop)
  assert.deepEqual([state,providerWrites,decision.choice,decision.revisit],['recorded',0,'stop',null])
  const {spend,campaign,results} = decision.evidence
  // The network stopped at the hard cap. Dollars out and euros back are never netted.
  assert.deepEqual([spend.totals,campaign.capMicros,campaign.capReached],[[{currency:'USD',spendMicros:usd(140),spend:'140.00'}],usd(140),true])
  assert.deepEqual([results.source.inquiries,results.source.funded,results.source.money],
    [2,1,[line('EUR',0,usd(70),usd(70)),line('USD',usd(140),0,usd(-140))]])
  assert.deepEqual([results.otherCampaigns,results.unattributed[0].reason,results.gaps],[1,'no_tag',['outcome_unknown','results_unattributed']])

  // The record does not act. The stop is a separate write, confirmed at the network and kept beside the decision.
  assert.equal(network.campaign(first.networkId).status,'active')
  assert.equal((await write('apply',{op:'stop',id,idempotency_key:'stop'})).campaign.status,'stopped')
  await restart()
  const back = await read({id})
  assert.deepEqual([back.read,back.campaign.network_state.status,back.decisions],['complete','stopped',[decision]])
  assert.deepEqual((await write('decide',stop)).decision,decision)
  assert.equal((await write('decide',{...stop,reasons:'Changed.'})).code,'idempotency_conflict')

  // Without inquiry records or a spend answer the figures stay unknown, never zero.
  network.failNext('spend')
  const keep = {id:other.id,choice:'keep',reasons:'Too early.',revisit:'2027-05-15',from:'2027-05-01',to:'2027-05-08',idempotency_key:'other-1'}
  const unknown = (await write('decide',keep)).decision.evidence
  assert.deepEqual([unknown.spend.status,unknown.spend.totals,unknown.results],['read_failed',null,null])
  // The network last answered yesterday, so what today cost is unknown too.
  network.setClock('2027-05-07T23:00:00.000Z','2027-05-05')
  const today = (await write('decide',{...keep,from:'2027-05-08',to:'2027-05-09',idempotency_key:'other-2'})).decision.evidence.spend
  assert.deepEqual([today.status,today.totals],['partial',null])
  // Finished days without a figure are named beside the cost, for the agent and for the owner.
  const late = await write('decide',{...keep,idempotency_key:'other-3'})
  assert.deepEqual(late.decision.evidence.spend.notReported,['2027-05-05','2027-05-06'])
  assert.match(await (await owner(new URL(late.url).pathname+new URL(late.url).search)).text(),/Cost leaves out 2027-05-05 to 2027-05-06, because the network has not reported it yet/)
  assert.deepEqual((await read({})).decisions.map(row=>[row.campaign,row.choice,row.revisit]),[[other.id,'keep','2027-05-15'],[id,'stop',null]])

  for (const [change,code,field] of [[{revisit:undefined},'invalid_arguments','revisit'],[{revisit:'2027-05-07'},'invalid_arguments','revisit'],
    [{id:'0'.repeat(64)},'unknown_campaign']]) {
    const refused = await write('decide',{...keep,...change,idempotency_key:crypto.randomUUID()})
    assert.deepEqual([refused.code,refused.field],[code,field])
  }
  assert.equal((await call('campaigns:read','campaign.decide',keep)).code,'insufficient_scope')
  // The approval page adds up the inquiries the saved evidence counts: this campaign's own, inside the window.
  await policy(false,{...held,rules:[...held.rules,hold('sensitive')]})
  const page = await write('decide',{...stop,results:{through:'2027-05-07',inquiries:[...inquiries,
    {id:'private-5',day:'2027-04-20',source,campaign:'first',outcome:'funded',contributionMicros:usd(999),currency:'USD'}]},idempotency_key:'page'})
  assert.equal(page.code,'approval_required',JSON.stringify(page))
  const {items} = (await (await owner('/agents/api/approvals/'+page.approval.id)).json()).approval.summary
  assert.deepEqual(items.filter(item => /^(Inquiries|Outside|Not tagged|Contribution)/.test(item)),['Inquiries supplied: 5 through 2027-05-07 (1 funded, 1 lost)',
    'Outside the window: 1 of them, left out of the outcomes here','Not tagged with this campaign: 2 of them, left out of the outcomes here','Contribution supplied: EUR 70.00'])
  await policy(true)
  assert.equal((await write('decide',{...keep,idempotency_key:'paused'})).code,'agents_paused')
  const saved = await (await database()).prepare('SELECT * FROM trivet_campaign_decisions').all()
  assert.equal(saved.results.length,4)
  assert.doesNotMatch(JSON.stringify(saved.results),/private-/)
})

test('the current Google Ads month joins by numeric campaign ID and leaves unreported days unknown',async t=>{
  const account = '1234567890', customer = {id:account,currencyCode:'USD',timeZone:'America/Los_Angeles'}
  const days = Array.from({length:12},(_,i)=>'2027-03-'+String(i+1).padStart(2,'0'))
  let skip, omit
  const {call} = await campaignWorker(t,async req=>{
    const {query} = await req.json()
    if (!query.includes('metrics.')) return Response.json({results:[{customer}],totalResultsCount:'1'})
    const rows = days.filter(day=>day!==skip && !(day===omit && query.includes('FROM campaign'))).map(date=>({customer,segments:{date},metrics:{costMicros:'10000001'},
      ...(query.includes('FROM campaign') ? {campaign:{id:'71',name:'Garden',status:'ENABLED',resourceName:`customers/${account}/campaigns/71`}} : {})}))
    return Response.json({results:rows,totalResultsCount:String(rows.length)})
  },'2027-03-13T20:00:00.000Z')
  const results = {through:'2027-03-12',inquiries:[
    {id:'g1',day:'2027-03-10',source:'google',campaign:'71',outcome:'funded',contributionMicros:usd(90),currency:'USD'},
    {id:'g2',day:'2027-03-11',source:'google',campaign:'Garden',outcome:'funded',contributionMicros:usd(500),currency:'USD'}]}
  const read = async () => (await call('campaigns:read','campaign.read',{account,currentMonth:true,results})).sourceResults
  const view = await read()
  assert.deepEqual([view.window.to,view.sources[0].name,view.sources[0].funded,view.sources[0].money],
    ['2027-03-13','Garden',1,[line('USD',120000012,usd(90),usd(90)-120000012)]])
  assert.deepEqual([view.sources[0].weeks.length,view.unattributed[0].reason],[2,'tag_not_matched'])
  skip = '2027-03-03'
  const sparse = await read()
  assert.deepEqual([sparse.sources[0].weeks[0].spendStatus,sparse.sources[0].money],['partial',[line('USD',110000011,usd(90),null)]])
  assert.ok(sparse.gaps.includes('spend_days_missing'))
  // The account spent on this day and no campaign accounts for it, so the campaign's cost is not complete.
  skip = undefined; omit = '2027-03-10'
  const untied = await read()
  assert.deepEqual([untied.sources[0].weeks[1].spendStatus,untied.sources[0].money,untied.totals.money],
    ['partial',[line('USD',110000011,usd(90),null)],[line('USD',110000011,usd(90),null)]])
  assert.ok(untied.gaps.includes('spend_days_missing'))
})
