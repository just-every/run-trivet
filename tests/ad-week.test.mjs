// A paid-advertising agent's working week, Monday 1 to Friday 5 March 2032, and the Monday after, on the built Worker through /mcp.
// Larkfield Heating and Cooling is invented. Lee owns it and gave the agent 1,500 dollars for March. Dana logs inquiries,
// often a day or two late. Only the ad network is simulated. The script takes four parts besides the agent's:
// the network (spend, a review hold, one lost answer), customers (inquiries and jobs), Dana (when they are logged)
// and Lee (company policy, and opening the private pages).
// Run it again after a build:
//   TRIVET_WEEK_TRACE=/tmp/week.txt node --experimental-strip-types --test tests/ad-week.test.mjs
import { appendFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { autonomousPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import network from './ad-network.mjs'
import { campaignWorker, Response } from './campaign-worker.mjs'
import { proveLongApproval } from './long-approval.mjs'

// The signer, the store and the Worker share one moved clock.
const RealDate = Date
let shift = 0
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now()+shift])) }
  static now() { return RealDate.now()+shift }
}

const usd = amount => amount*1e6
const trace = process.env.TRIVET_WEEK_TRACE
if (trace) writeFileSync(trace,'')
const note = (...lines) => { if (trace) appendFileSync(trace,lines.map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n')+'\n\n') }

const ads = {
  repair:{name:'Emergency repair',daily:50,cap:450,headline:'No heat? Same-day repair'},
  installs:{name:'Heat pump installs',daily:60,cap:450,headline:'Heat pump quotes in a day'},
  tuneup:{name:'Spring tune-up',daily:40,cap:300,headline:'Spring tune-up for 49 dollars'},
  rebate:{name:'Rebate check',daily:30,cap:300,headline:'Check your heat pump rebate'},
}
// Dollars and clicks delivered by day of March. Installs runs at twice its daily budget on Monday. The tune-up is stopped on
// Thursday morning and is still charged 6 dollars for that day. The rebate ad never leaves review.
const delivered = {
  repair:{1:[46,11],2:[50,12],3:[49,12],4:[68,15]}, installs:{1:[118,24],2:[41,9],3:[31,6],4:[29,6]},
  tuneup:{1:[38,52],2:[40,60],3:[39,58],4:[6,8]}, rebate:{},
}
// Each customer: the day they got in touch, and what Dana's record says from the day in each key on.
const job = contribution => ({outcome:'funded',...(contribution === undefined ? {} : {contributionMicros:usd(contribution),currency:'USD'})})
const open = {outcome:'open'}, lost = {outcome:'lost'}, refunded = contribution => ({...job(contribution),outcome:'refunded'})
const customers = [
  ...Array.from({length:15},(_,i) => {
    const day = i < 4 ? 1 : i < 9 ? 2 : 3
    return {id:'t'+(i+1),day,ad:'tuneup',record:{[day+1]:open,...(i === 14 ? {} : {[i < 9 ? 4 : 5]:lost})}}
  }),
  {id:'r1',day:1,ad:'repair',record:{2:open,4:job(420),8:refunded(-180)}},   // handed back over the weekend, after 180 dollars of parts
  {id:'r2',day:2,ad:'repair',record:{4:open,5:job(),8:refunded()}},          // logged two days late, funded with no figure yet, then refunded
  {id:'r3',day:4,ad:'repair',record:{5:open}},
  {id:'h1',day:2,ad:'installs',record:{3:open}},
  {id:'p1',day:2,record:{3:open,5:job(160)}},                    // rang the office, so no tag
]

test('an agent runs a week of paid ads inside 1,500 dollars and its owner reads what each source cost and earned',async t=>{
  const writes = []
  let today = 1
  const date = day => '2032-03-0'+day
  const setClock = () => {
    shift = RealDate.parse(date(today)+'T14:00:00Z')-RealDate.now()
    network.setClock(date(today)+'T14:00:00Z',today > 2 ? date(today-2) : today === 2 ? '2032-02-29' : '2032-02-28')
  }
  setClock()
  t.after(() => { globalThis.Date = RealDate })
  const worker = await campaignWorker(t,async req=>{
    const {pathname} = new URL(req.url)
    const body = req.method === 'GET' ? null : await req.clone().json()
    if (body) writes.push(req.method+' '+pathname)
    const answer = await network.fetch(req)
    if (!/rebate/i.test(body?.spec?.creative.headline ?? '')) return new Response(await answer.text(),{status:answer.status})
    const {campaign} = await answer.json()
    network.revise(campaign.id,{status:'in_review',review:'Government programme claims need a manual check. No date given.'})
    return Response.json({campaign:network.campaign(campaign.id)})
  },() => shift,true)
  // Lee's rule: the agent may commit up to 1,500 dollars in a day. More waits for Lee.
  const rules = {...autonomousPolicy(),rules:[...autonomousPolicy().rules,
    {id:'march',class:'money',seed:'trivet',max_per_day:{amount:150000,currency:'USD'},do:'autonomous'},
    {id:'more',class:'money',do:'approval',approver:['sponsor'],wait:'PT24H'}]}
  await worker.policy(false,rules)

  let calls = 0
  const say = async (scope,name,args) => {
    calls++
    const answer = await worker.call(scope,name,args)
    note('AGENT trivet.'+name,args,'ANSWER',answer)
    assert.equal(answer.code,undefined,JSON.stringify(answer))
    return answer
  }
  const read = args => say('campaigns:read','campaign.read',args)
  const apply = args => say('campaigns:write','campaign.apply',args)
  const campaigns = {}
  const id = ad => campaigns[ad].id
  // March so far, with every inquiry Dana has logged by this morning.
  const march = () => ({from:date(1),to:'2032-04-01',...(today === 1 ? {} : {results:{through:date(today-1),
    inquiries:customers.flatMap(({id,day,ad,record}) => {
      const known = Object.keys(record).filter(from => from <= today).at(-1)
      return known ? [{id,day:date(day),...(ad ? {source:campaigns[ad].source,campaign:ad} : {}),...record[known]}] : []
    })}})})
  const decide = (ad,choice,reasons,revisit) => say('campaigns:write','campaign.decide',{id:id(ad),choice,reasons,
    ...(revisit ? {revisit} : {}),...march(),idempotency_key:`${today}-${ad}-${choice}`})
  const morning = async day => {
    for (const ad in ads) for (const [spent,[amount,clicks]] of Object.entries(delivered[ad]))
      if (spent == day-1) network.deliver(campaigns[ad].networkId,date(spent),{spendMicros:usd(amount),clicks,impressions:clicks*30})
    today = day
    setClock()
    await worker.restart()
    await worker.policy(false,rules)
    note('===== '+date(day))
    const {sourceResults} = await read(march())
    return ad => {
      const {inquiries,funded,lost,money} = sourceResults.sources.find(row => row.campaign === ad)
      return [inquiries,funded,lost,...money.flatMap(row => [row.spendMicros,row.contributionMicros,row.contributionLessSpendMicros]).map(value => value === null ? null : value/1e6)]
    }
  }
  const committed = async () => {
    const [{currency,committedMicros,openCapMicros,closedSpentMicros},...others] = (await read({})).commitments
    assert.deepEqual([currency,others],['USD',[]])
    return [committedMicros,openCapMicros,closedSpentMicros].map(value => value/1e6)
  }
  // Lee opens a private page.
  let desk = worker.owner
  const lee = async path => {
    const html = await (await desk(path)).text()
    const text = html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')
    note('LEE opens '+path,text)
    return text
  }

  note('===== '+date(1))
  const proposal = {month:'2032-03',newSpendMicros:usd(1500),currency:'USD',revisit:date(5),
    rationale:'Lee set 1,500 dollars for March. Four ads, capped at 450, 450, 300 and 300.'}
  const budget = await say('budgets:write','budget.save',{proposal,idempotency_key:'march'})
  assert.match(await lee('/app?campaigns'),/No campaigns bought through Trivet yet\. Ads you run yourself at Meta, Google or another ad company are not listed here/)
  assert.match(await lee('/app?budgets'),/Actual spend Unmeasured/)
  for (const [key,{name,daily,cap,headline}] of Object.entries(ads)) campaigns[key] = (await apply({op:'create',launch:true,
    idempotency_key:'buy-'+key,campaign:{key,name,currency:'USD',dailyBudgetMicros:usd(daily),capMicros:usd(cap),startDate:date(1),endDate:'2032-03-31',
      audience:{locations:['US']},creative:{headline,body:'Larkfield Heating and Cooling. Local licensed crew.',destination:'https://larkfield.example/'+key}}})).campaign
  assert.equal(campaigns.rebate.network_state.status,'in_review')
  assert.deepEqual(await committed(),[1500,1500,0])
  await decide('rebate','keep','The network is checking the ad by hand and gave no date.',date(3))

  let source = await morning(2)
  assert.deepEqual(source('installs'),[0,0,0,118,0,-118])
  await decide('installs','change','118 dollars went out on Monday against a daily budget of 60. Halve the daily budget. No inquiry yet.',date(3))
  await decide('repair','keep','46 dollars, one inquiry still open.',date(3))
  await decide('tuneup','keep','Four inquiries for 38 dollars. None has an outcome yet.',date(3))
  network.failNext('change')
  const cut = {op:'change',id:id('installs'),revision:1,set:{dailyBudgetMicros:usd(30)},idempotency_key:'cut-installs'}
  assert.equal((await apply(cut)).state,'unknown')
  const settled = await read({id:id('installs')})
  assert.deepEqual([settled.resolved,settled.campaign.network_state.dailyBudgetMicros],['change',usd(30)])

  source = await morning(3)
  assert.deepEqual([source('installs')[3],source('tuneup')],[159,[9,0,0,78,0,-78]])
  await decide('installs','keep','Tuesday cost 41 dollars after the cut. One quote is open.',date(5))
  await decide('repair','keep','96 dollars, one inquiry logged so far. Dana logs repairs late.',date(4))
  await decide('tuneup','keep','Nine cheap inquiries and no outcome on any of them. Dana calls them back today.',date(4))
  await decide('rebate','keep','Still in review and has cost nothing. Its 300 dollar cap stays reserved.',date(5))

  source = await morning(4)
  assert.deepEqual([source('tuneup'),source('repair')],[[15,0,9,117,0,-117],[2,1,0,145,420,275]])
  await decide('tuneup','stop','117 dollars and 15 inquiries. The nine that have been called back rent their homes or live too far away.')
  assert.equal((await apply({op:'stop',id:id('tuneup'),idempotency_key:'stop-tuneup'})).campaign.network_state.status,'stopped')
  // 183 dollars are free. Thursday's last clicks are not in yet, so the agent leaves some of it.
  assert.deepEqual(await committed(),[1317,1200,117])
  await decide('repair','change','One job left 420 dollars after its own costs, for 145 dollars of ads. Raise the cap by 150 of the 183 dollars the stop freed.',date(5))
  await apply({op:'change',id:id('repair'),revision:1,set:{capMicros:usd(600),dailyBudgetMicros:usd(70)},idempotency_key:'raise-repair'})
  assert.deepEqual(await committed(),[1467,1350,117])
  await decide('installs','keep','190 dollars and one open quote. Spending is back under control.',date(5))

  source = await morning(5)
  // The second repair job is funded with no figure yet, so its return is unknown.
  assert.deepEqual(['repair','installs','tuneup','rebate'].map(source),
    [[3,2,0,213,420,null],[1,0,0,219,0,-219],[15,0,14,123,0,-123],[0,0,0,0,0,0]])
  await decide('repair','keep','Two funded jobs from three inquiries. The second has no figure yet.','2032-03-08')
  await decide('installs','keep','219 dollars and one open quote. Stop on Wednesday if it does not turn into a job.','2032-03-10')
  await decide('tuneup','stop','Final cost 123 dollars. 14 of 15 inquiries are lost and one is open.')
  const held = await decide('rebate','keep','Held since Monday. It has cost nothing and brought nothing.','2032-03-10')
  assert.deepEqual(await committed(),[1473,1350,123])
  await say('budgets:write','budget.save',{previousId:budget.id,idempotency_key:'march-week-2',proposal:{...proposal,revisit:'2032-03-12',
    rationale:'Next week I ask for no more money. Lee: send the rebate programme document the network wants, or let me move that 300 dollars to repairs on 10 March. '
      +'Dana: the figure for the second repair job, and ask callers which ad they saw.'}})

  // Friday. Lee follows the address the agent was given and needs nothing else.
  const page = await lee(new URL(held.url).pathname+new URL(held.url).search)
  assert.match(page,/can cost up to \$1,473\.00/)
  const part = name => page.slice(page.indexOf(name+' ')).split(' Earlier decisions (')[0]
  assert.match(part('Emergency repair'),/Running .*Keep Two funded jobs.* Cost \$213\.00 Inquiries 3 Funded jobs 2 Refunded jobs 0 Contribution so far \$420\.00 Contribution less cost so far Unknown .*1 funded job has no contribution figure yet\. 1 inquiry matches no campaign, 1 funded/)
  assert.match(part('Heat pump installs'),/Cost \$219\.00 Inquiries 1 Funded jobs 0 .*1 inquiry still open/)
  assert.match(part('Spring tune-up'),/Stopped .*Stop Final cost.* Cost \$123\.00 Inquiries 15 Funded jobs 0/)
  assert.match(part('Rebate check'),/Held for review by the network .*Government programme claims.* Cost \$0\.00/)
  // Monday's decision had no inquiry records. It still says so.
  assert.match(page,/gave no date\. Cost \$0\.00 Inquiries Unknown Funded jobs Unknown Refunded jobs Unknown Contribution so far Unknown/)
  assert.match(await lee('/app?budgets'),/Open Campaigns for actual spend and results/)
  assert.equal((await worker.unsigned('/app?campaigns')).status,303)
  // Four purchases, the cut that lost its answer, one stop and one raise. Nothing was sent twice.
  assert.deepEqual(writes.map(write => write.split(' ')[0]),['POST','POST','POST','POST','PATCH','POST','PATCH'])

  // The Monday after. Both repair jobs were refunded, one with its cost known. The stopped tune-up gets a late charge of 2 dollars.
  network.deliver(campaigns.tuneup.networkId,date(5),{spendMicros:usd(2),clicks:1,impressions:30})
  source = await morning(8)
  // A week has passed since Lee signed in, so Lee signs in again.
  desk = await worker.operator(await (await worker.database()).prepare("SELECT id FROM oa_operators WHERE role='owner'").first('id'))
  assert.deepEqual([source('repair'),source('tuneup')],[[3,0,0,213,-180,null],[15,0,14,125,0,-125]])
  await read({id:id('tuneup')})
  assert.deepEqual(await committed(),[1475,1350,125])
  const refund = await decide('repair','pause','Both jobs were refunded. One cost 180 dollars in parts and Dana has no figure for the other.',date(9))
  assert.equal((await apply({op:'pause',id:id('repair'),idempotency_key:'pause-repair'})).campaign.network_state.status,'paused')
  // A pause can be lifted, so its whole cap stays committed.
  assert.deepEqual(await committed(),[1475,1350,125])
  const after = await lee(new URL(refund.url).pathname+new URL(refund.url).search)
  assert.match(after,/can cost up to \$1,475\.00/)
  const repair = after.slice(after.indexOf('Emergency repair ')).split(' Heat pump installs ')[0]
  assert.match(repair,/Paused .*Funded jobs 0 Refunded jobs 2 Contribution so far -\$180\.00 Contribution less cost so far Unknown .*1 refunded job has no contribution figure yet/)
  // Friday's decision keeps the figures it was made on.
  assert.match(repair,/Earlier decisions .*Two funded jobs.* Funded jobs 2 Refunded jobs 0 Contribution so far \$420\.00/)
  assert.equal((await desk('/app?campaigns&after=unknown')).status,404)
  // Restoring a backup numbers the rows anew, here the other way round. The latest decision is still Monday's pause.
  const latest = (await read({})).decisions, restored = await worker.database()
  await restored.batch(['CREATE TABLE copy AS SELECT * FROM trivet_campaign_decisions ORDER BY rowid DESC','DELETE FROM trivet_campaign_decisions',
    'INSERT INTO trivet_campaign_decisions SELECT * FROM copy ORDER BY rowid','DROP TABLE copy'].map(sql => restored.prepare(sql)))
  assert.deepEqual((await read({})).decisions,latest)
  assert.equal(await lee(new URL(refund.url).pathname+new URL(refund.url).search),after)
  assert.deepEqual(writes.slice(7),['POST /campaigns/'+campaigns.repair.networkId+'/status'])
  note('Agent calls: '+calls)
})

test('the owner has thirty days to answer a held purchase, which then happens once',proveLongApproval)
