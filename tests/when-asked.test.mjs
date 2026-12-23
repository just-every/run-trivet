// What the approval page says about the month's money, and that these figures do not end a request that waits.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { campaign, desk, held, movedClock } from './campaign-review.mjs'

const usd = amount => amount*1e6
const day = n => new Date(Date.now()+n*864e5).toISOString().slice(0,10)
const month = day(0).slice(0,7)
const ad = (key,cap,extra = {}) => ({op:'create',launch:true,idempotency_key:key,campaign:{...campaign,key,name:key,dailyBudgetMicros:usd(1),
  capMicros:usd(cap),startDate:day(0),endDate:day(20),...extra}})
const lines = row => row.summary.items.filter(line => line.startsWith('When asked · ')).map(line => line.slice('When asked · '.length))

test('a purchase shows the limit of the month, what is committed and what a yes would leave',async t => {
  const {policy,request,decide,call,owner,apply,today} = await desk(t)
  await policy(false,held)
  const first = await request(ad('first',100))
  const [asked,...unknown] = lines(first)
  assert.match(asked,/^\d{4}-\d\d-\d\d \d\d:\d\d UTC\. These figures stay as they were then\.$/)
  assert.deepEqual(unknown,[`Limit for ${month} · not recorded`,'Already spent or promised outside Trivet · not recorded',
    'Left after a yes · not known without a recorded limit'])

  const outside = {source:'Flyers',through:day(0),spentMicros:usd(100),promisedMicros:usd(50)}
  const draft = async (key,extra) => assert.equal((await call('budgets:write','budget.save',{idempotency_key:key,
    proposal:{month,newSpendMicros:0,currency:'USD',rationale:'The month.',outside:{...outside,...extra}}})).code,undefined)
  await draft('no-limit',{})
  assert.deepEqual(lines(await request(ad('told',100))).slice(1),[`Limit for ${month} · not recorded`,
    `Already spent or promised outside Trivet · USD 100.00 (100000000 micros) spent and USD 50.00 (50000000 micros) promised, as told through ${day(0)}`,
    'Already committed to ads bought here · USD 0.00 (0 micros)','Left after a yes · not known without a recorded limit'])
  await draft('limit',{limitMicros:usd(400)})
  const second = await request(ad('second',200)), third = await request(ad('third',120))
  assert.deepEqual(lines(second).slice(1),[`Limit for ${month} · USD 400.00 (400000000 micros)`,
    `Already spent or promised outside Trivet · USD 100.00 (100000000 micros) spent and USD 50.00 (50000000 micros) promised, as told through ${day(0)}`,
    'Already committed to ads bought here · USD 0.00 (0 micros)',
    'Left after a yes · USD 50.00 (50000000 micros), counting all of the new USD 200.00 (200000000 micros). Other requests that wait are not counted.'])
  assert.deepEqual(lines(await request(ad('euros',10,{currency:'EUR'})))[1],`Limit for ${month} · not recorded`)
  assert.ok((await (await owner('/agents/approvals/'+second.id)).text()).includes(`Limit for ${month} · USD 400.00`))

  // The first yes changes what is left. The others were asked before it, still wait, and run on their own yes.
  assert.equal((await decide(second)).state,'executed')
  const noted = (await apply(ad('third',120))).business_request.arguments
  assert.equal((await today(noted)).state,'pending')
  assert.equal((await decide(third)).state,'executed')
  assert.equal((await decide(first)).state,'executed')

  // A new request sees all of it, and says that the month would be over.
  const over = lines(await request(ad('over',10)))
  assert.equal(over[3],'Already committed to ads bought here · USD 420.00 (420000000 micros)')
  assert.match(over[4],/^Left after a yes · minus USD 180\.00 \(180000000 micros\)/)
  // A later draft in another currency leaves the limit in this one as it is.
  assert.equal((await call('budgets:write','budget.save',{idempotency_key:'euros-limit',
    proposal:{month,newSpendMicros:0,currency:'EUR',rationale:'The month.',outside:{...outside,limitMicros:usd(900)}}})).code,undefined)
  assert.deepEqual(lines(await request(ad('over-again',10))).slice(1),over.slice(1))
  assert.equal(lines(await request(ad('euros-again',10,{currency:'EUR'})))[1],`Limit for ${month} · EUR 900.00 (900000000 micros)`)
  // A higher cap is new money too.
  const {campaigns} = await call('campaigns:read','campaign.read',{}), bought = campaigns.find(row => row.campaign === 'third')
  const raise = await request({op:'change',id:bought.id,revision:bought.revision,set:{capMicros:usd(150)},idempotency_key:'raise'})
  assert.match(lines(raise).find(line => line.startsWith('Left')),/^Left after a yes · minus USD 200\.00 .*new USD 30\.00/)
})

test('a higher cap for an ended campaign that runs on counts the cap its end had freed',async t => {
  const clock = movedClock(t), start = new Date()
  clock.move(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,5,12)-start)
  const {policy,request,call,read,restart,signIn} = await desk(t,undefined,clock.instant)
  await policy()
  const buy = async key => (await call('campaigns:write','campaign.apply',ad(key,100,{endDate:day(1)}))).campaign
  const ended = await buy('ended'), unread = await buy('unread')
  network.deliver(ended.networkId,day(0),{spendMicros:usd(10)})
  const outside = () => ({source:'Flyers',through:day(0),spentMicros:0,promisedMicros:0,limitMicros:usd(500)})
  const next = async (days,key) => {
    clock.move(clock.instant()+days*864e5)
    await restart(); await signIn(); await policy()
    await call('budgets:write','budget.save',{idempotency_key:key,proposal:{month:day(0).slice(0,7),newSpendMicros:0,currency:'USD',rationale:'The month.',outside:outside()}})
  }
  const left = async (id,key,set) => {
    await policy(false,held)
    const found = lines(await request({op:'change',id,revision:1,set:{capMicros:usd(120),...set},idempotency_key:key}))
    committed = found.at(-2)
    return found.at(-1)
  }
  let committed
  await next(3,'this-month')
  await read({id:ended.id})
  // The other one was not read since it ended, so its whole cap still counts.
  assert.equal(await left(ended.id,'on',{endDate:day(5)}),'Left after a yes · at least USD 280.00 (280000000 micros), counting all of the new USD 20.00 (20000000 micros)'
    + ' and USD 90.00 (90000000 micros) that its end had freed. Other requests that wait are not counted.')
  assert.match(committed,/not known by month, because some .* were not read since they ended$/)
  assert.match(await left(ended.id,'only-higher',{}),/at least USD 370\.00 .*new USD 20\.00 \(20000000 micros\)\. Other/)
  // In a later month it counts nothing until it runs on.
  await next(30,'next-month')
  assert.match(await left(unread.id,'later',{endDate:day(5)}),/^Left after a yes · USD 380\.00 .*new USD 20\.00 .*and USD 100\.00 .*had freed/)
})

test('a higher cap is held against the month its ad starts in',async t => {
  const {policy,request,call} = await desk(t)
  await policy()
  const now = new Date(), first = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+2,1)).toISOString().slice(0,10), start = first.slice(0,8)+'10'
  await call('budgets:write','budget.save',{idempotency_key:'later-month',proposal:{month:first.slice(0,7),newSpendMicros:0,currency:'USD',rationale:'The month.',
    outside:{source:'Flyers',through:first,spentMicros:0,promisedMicros:0,limitMicros:usd(300)}}})
  const {campaign:{id}} = await call('campaigns:write','campaign.apply',ad('later',50,{startDate:start,endDate:first.slice(0,8)+'20'}))
  await policy(false,held)
  const raised = lines(await request({op:'change',id,revision:1,set:{capMicros:usd(80)},idempotency_key:'raise'}))
  assert.equal(raised[2],`Limit for ${first.slice(0,7)} · USD 300.00 (300000000 micros)`)
  assert.equal(raised[4],'Already committed to ads bought here · USD 50.00 (50000000 micros)')
  assert.match(raised[5],/^Left after a yes · USD 220\.00 .*new USD 30\.00/)
})

test('an extension shows the last read spend with its time, and a later read does not end the request',async t => {
  const {policy,request,decide,call,read,database} = await desk(t)
  await policy()
  const {campaign:{id,networkId}} = await call('campaigns:write','campaign.apply',ad('longer',100))
  network.deliver(networkId,day(0),{spendMicros:usd(12)})
  const {campaign:seen} = await read({id})
  await policy(false,{...held,rules:[...held.rules,{id:'standard',class:'standard',do:'approval',approver:['sponsor'],wait:'PT1H'}]})
  const longer = (endDate,key) => ({op:'change',id,revision:1,set:{endDate},idempotency_key:key})
  const asked = await request(longer(day(30),'longer-a'))
  assert.deepEqual(lines(asked).slice(1),
    [`Last read spend · USD 12.00 (12000000 micros), read ${seen.network_state.as_of.slice(0,16).replace('T',' ')} UTC`])
  assert.deepEqual(lines(await request(longer(day(10),'shorter'))),[])

  network.deliver(networkId,day(0),{spendMicros:usd(15)})
  assert.equal((await read({id})).campaign.network_state.spentMicros,usd(15))
  assert.equal((await decide(asked)).state,'executed')

  // A request saved by a version without these lines goes on as it was asked.
  const old = await request({...longer(day(40),'longer-b'),revision:2}), db = await database()
  const bare = {...old.summary,items:old.summary.items.filter(line => !line.startsWith('When asked · '))}
  assert.equal(bare.items.length,old.summary.items.length-2)
  const canonical = value => Array.isArray(value) ? '['+value.map(canonical).join(',')+']' : value && typeof value === 'object'
    ? '{'+Object.keys(value).sort().map(key => JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}' : JSON.stringify(value)
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(bare)))).toString('hex')
  await db.prepare("UPDATE agent_door_approvals SET saved=json_set(saved,'$.summary',json(?),'$.summary_sha256',?) WHERE id=?").bind(JSON.stringify(bare),digest,old.id).run()
  assert.equal((await decide({...old,summary_sha256:digest})).state,'executed')
})
