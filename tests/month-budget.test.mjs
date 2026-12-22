// Harrow Lane Plumbing's May 2032, played on the built Worker through /mcp. The company is invented and only the ad network is
// simulated. Two campaigns ended in April, one runs on from April, one is paused, one is billed in euros and the office pays
// for flyers. The agent reads what is left of May on its first day, on the 5th while a day is still unreported, and on its last.
//   TRIVET_MONTH_TRACE=/tmp/month.txt node --experimental-strip-types --test tests/month-budget.test.mjs
import { appendFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { campaignWorker } from './campaign-worker.mjs'

const RealDate = Date
let shift = 0
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [RealDate.now()+shift])) }
  static now() { return RealDate.now()+shift }
}
const usd = amount => amount*1e6
const trace = process.env.TRIVET_MONTH_TRACE
if (trace) writeFileSync(trace,'')
const note = value => { if (trace) appendFileSync(trace,(typeof value === 'string' ? value : JSON.stringify(value,null,1))+'\n\n') }

test('what is left of a month counts that month only and says how long the money lasts',async t => {
  const at = (day,finalThrough) => {
    shift = RealDate.parse(day+'T14:00:00Z')-RealDate.now()
    network.setClock(day+'T14:00:00Z',finalThrough)
  }
  at('2032-04-10','2032-04-09')
  t.after(() => { globalThis.Date = RealDate })
  const worker = await campaignWorker(t,network.fetch,() => shift,true)
  const ok = async (scope,name,args) => {
    const answer = await worker.call(scope,name,args)
    assert.equal(answer.code,undefined,JSON.stringify(answer))
    return answer
  }
  const morning = async (day,finalThrough) => { at(day,finalThrough); await worker.restart(); await worker.policy(); note('===== '+day) }
  const buy = async (key,cap,endDate,currency = 'USD') => (await ok('campaigns:write','campaign.apply',{op:'create',launch:true,idempotency_key:key,campaign:{
    key,name:key,currency,dailyBudgetMicros:usd(60),capMicros:usd(cap),startDate:new Date().toISOString().slice(0,10),...(endDate ? {endDate} : {}),audience:{locations:['US']},
    creative:{headline:key,body:'Harrow Lane Plumbing',destination:'https://harrowlane.example/'+key}}})).campaign
  const act = (op,{id}) => ok('campaigns:write','campaign.apply',{op,id,idempotency_key:op+id})
  const spend = (campaign,days) => { for (const [day,dollars] of Object.entries(days)) network.deliver(campaign.networkId,'2032-'+day,{spendMicros:usd(dollars)}) }
  const budget = (key,source,through,spent,promised) => ok('budgets:write','budget.save',{idempotency_key:key,proposal:{month:'2032-05',newSpendMicros:0,currency:'USD',
    rationale:'What the office pays for May.',outside:{source,through,spentMicros:usd(spent),promisedMicros:usd(promised),limitMicros:usd(1500)}}})
  const read = async () => { const answer = await ok('campaigns:read','campaign.read',{}); note({commitments:answer.commitments,outsideTrivet:answer.outsideTrivet}); return answer }
  const {id:ownerId} = await (await worker.database()).prepare("SELECT id FROM oa_operators WHERE role='owner'").first()
  const owner = async () => (await (await (await worker.operator(ownerId))('/app?campaigns')).text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')

  const ended = await buy('easter',400,'2032-04-30'), stopped = await buy('gutters',300,'2032-05-31'), drains = await buy('drains',900,'2032-06-30')
  const boilers = await buy('boilers',300,null), euros = await buy('dublin',500,null,'EUR')
  spend(ended,{'04-12':380}); spend(stopped,{'04-12':90}); spend(drains,{'04-20':200}); spend(boilers,{'04-20':50}); spend(euros,{'04-20':70})
  await morning('2032-04-25','2032-04-23')
  await act('stop',stopped)

  // The first day. April's campaigns cost May nothing, though nobody has read the ended one again.
  await morning('2032-05-01','2032-04-29')
  const flyers = await budget('may','Flyers','2032-05-01',100,200)
  let {outsideTrivet:month,commitments} = await read()
  assert.equal(commitments.find(row => row.currency === 'USD').committedMicros,usd(400+90+900+300))
  assert.deepEqual([month.timeZone,month.here.spentMicros,month.committedHereMicros,month.leftMicros,month.otherCurrencies],['UTC',0,usd(700+250),usd(250),['EUR']])
  assert.deepEqual([month.outlook.status,month.outlook.basedOn],['not_enough_to_say',[]])
  // The owner's page reads saved records only. They cannot split a campaign by month, so it gives no figure and says why.
  assert.match(await owner(),/A campaign that began before this month makes what is left unknown on this page\. Your agent can read it/)

  // The agent buys with the 250 dollars that are left. The network has not reported the 4th in full by the 5th.
  const heaters = await buy('heaters',250,'2032-05-31')
  spend(drains,{'05-01':28,'05-02':30,'05-03':32,'05-04':5}); spend(boilers,{'05-01':20}); spend(heaters,{'05-01':9,'05-02':10,'05-03':11}); spend(euros,{'05-02':40})
  await morning('2032-05-05','2032-05-04')
  await act('pause',boilers)
  month = (await read()).outsideTrivet
  // A pause can be lifted, so what its cap still allows stays counted. Its pace does not go on.
  assert.deepEqual([month.here.spentMicros,month.committedHereMicros,month.leftMicros,month.here.notRunning],[usd(145),usd(1200),0,[boilers.id]])
  // The caps hold: 700 dollars for the drains and 250 for the heaters, of which 28 days at 30 and 10 dollars use 700 and 250 at most.
  assert.deepEqual([month.outlook.basedOn,month.outlook.dailyPaceMicros,month.outlook.monthEndSpendMicros,month.outlook.lastsThrough,month.outlook.monthEndLeftMicros],
    [['2032-05-01','2032-05-02','2032-05-03'],usd(40),usd(20+700+250),'2032-05-31',usd(1200-970)])
  // Spending elsewhere grows. A second draft holds it, and the first is named as not counted.
  await budget('may-again','Flyers and radio','2032-05-05',400,500)
  month = (await read()).outsideTrivet
  assert.deepEqual([month.leftMicros,month.notCounted.drafts.map(draft => [draft.budgetId,draft.source])],[usd(-600),[[flyers.id,'Flyers']]])
  // 140 dollars through the 3rd, then 40 a day out of 600.
  assert.deepEqual([month.outlook.lastsThrough,month.outlook.monthEndLeftMicros],['2032-05-14',usd(600-970)])
  assert.match(month.outlook.says,/^At about \$40\.00 a day, the pace of 2032-05-01 to 2032-05-03, until a campaign reaches its cap, the money lasts through 2032-05-14 and the month ends \$370\.00 over\. Money elsewhere counts as told through 2032-05-05\.$/)
  assert.match(await owner(),/Only the latest counts/)
  // Reporting is down. What was spent is unknown and so is what is left, but it is at least this much.
  network.failNext('spend')
  month = (await read()).outsideTrivet
  assert.deepEqual([month.here,month.leftMicros,month.leftAtLeastMicros,month.outlook],[{status:'network_unavailable',spentMicros:null},null,usd(600-900-300-250),null])

  // The last day. The owner (played) resumed the boilers at the network on the 24th: the saved status still says paused, the
  // charges say it runs. The agent stops the heaters, which frees their cap, though their last day is not reported.
  for (let day = 4; day <= 30; day++) spend(drains,{['05-'+String(day).padStart(2,'0')]:20})
  for (let day = 24; day <= 30; day++) spend(boilers,{['05-'+day]:7})
  await morning('2032-05-31','2032-05-31')
  await act('stop',heaters)
  month = (await read()).outsideTrivet
  assert.deepEqual([month.month,month.here.spentMicros,month.here.notRunning,month.here.mayStillBeCharged,month.committedHereMicros],
    ['2032-05',usd(20+90+27*20+30+49),undefined,[heaters.id],usd(700+250+30)])
  assert.deepEqual([month.outlook.basedOn.length,month.outlook.dailyPaceMicros,month.outlook.monthEndSpendMicros],[7,usd(27),usd(20+90+27*20+30+49+27)])
  // June is another month and nobody has told Trivet anything about it.
  await morning('2032-06-01','2032-06-01')
  assert.equal((await read()).outsideTrivet,null)
})
