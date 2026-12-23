// What the approval page says about the month's money, and that these figures do not end a request that waits.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { campaign, desk, held, movedClock } from './campaign-review.mjs'
import { campaignWorker, Response } from './campaign-worker.mjs'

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
    `Already spent or promised outside Trivet · USD 100.00 spent and USD 50.00 promised, as told through ${day(0)}`,
    'Already committed to ads bought here · USD 0.00','Left after a yes · not known without a recorded limit'])
  await draft('limit',{limitMicros:usd(400)})
  const second = await request(ad('second',200)), third = await request(ad('third',120))
  assert.deepEqual(lines(second).slice(1),[`Limit for ${month} · USD 400.00`,
    `Already spent or promised outside Trivet · USD 100.00 spent and USD 50.00 promised, as told through ${day(0)}`,
    'Already committed to ads bought here · USD 0.00',
    'Left after a yes · USD 50.00, counting all of the new USD 200.00. Other requests that wait are not counted.'])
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
  assert.equal(over[3],'Already committed to ads bought here · USD 420.00')
  assert.match(over[4],/^Left after a yes · minus USD 180\.00, counting/)
  // A later draft in another currency leaves the limit in this one as it is.
  assert.equal((await call('budgets:write','budget.save',{idempotency_key:'euros-limit',
    proposal:{month,newSpendMicros:0,currency:'EUR',rationale:'The month.',outside:{...outside,limitMicros:usd(900)}}})).code,undefined)
  assert.deepEqual(lines(await request(ad('over-again',10))).slice(1),over.slice(1))
  assert.equal(lines(await request(ad('euros-again',10,{currency:'EUR'})))[1],`Limit for ${month} · EUR 900.00`)
  // A higher cap is new money too.
  const {campaigns} = await call('campaigns:read','campaign.read',{}), bought = campaigns.find(row => row.campaign === 'third')
  const raise = await request({op:'change',id:bought.id,revision:bought.revision,set:{capMicros:usd(150)},idempotency_key:'raise'})
  assert.match(lines(raise).find(line => line.startsWith('Left')),/^Left after a yes · minus USD 200\.00, .*new USD 30\.00/)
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
  assert.equal(await left(ended.id,'on',{endDate:day(5)}),'Left after a yes · at least USD 280.00, counting all of the new USD 20.00'
    + ' and USD 90.00 that its end had freed. Other requests that wait are not counted.')
  assert.match(committed,/not known by month, because some .* were not read since they ended$/)
  assert.match(await left(ended.id,'only-higher',{}),/at least USD 370\.00, .*new USD 20\.00\. Other/)
  // In a later month it counts nothing until it runs on.
  await next(30,'next-month')
  assert.match(await left(unread.id,'later',{endDate:day(5)}),/^Left after a yes · USD 380\.00, .*new USD 20\.00 .*and USD 100\.00 .*had freed/)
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
  assert.equal(raised[2],`Limit for ${first.slice(0,7)} · USD 300.00`)
  assert.equal(raised[4],'Already committed to ads bought here · USD 50.00')
  assert.match(raised[5],/^Left after a yes · USD 220\.00, .*new USD 30\.00/)
})

test('a request ends when the last day of its ad is over, and a first day that passed is said beside the yes',async t => {
  const clock = movedClock(t), mails = [], bought = []
  const long = {...held,rules:held.rules.map(rule => rule.do === 'approval' ? {...rule,wait:'P30D'} : rule)}
  const {call,policy,renew,hour,restart,operator,database,today} = await campaignWorker(t,async request => {
    if (new URL(request.url).origin === 'https://api.resend.com') { mails.push(await request.json()); return Response.json({id:'mail-'+mails.length}) }
    if (request.method !== 'GET') bought.push((await request.clone().json()).spec?.name ?? 'change')
    const answer = await network.fetch(request)
    return new Response(await answer.text(),{status:answer.status})
  },clock.instant,true,{settings:{MAIL_PROVIDER:'resend',MAIL_FROM:'Trivet <trivet@example.invalid>',MAIL_API_KEY:'synthetic'}})
  const ownerId = await (await database()).prepare("SELECT id FROM oa_operators WHERE role='owner'").first('id')
  let owner = await operator(ownerId)
  const move = async days => { clock.move(days*864e5); await restart(); owner = await operator(ownerId); await renew() }
  const apply = args => call('campaigns:write','campaign.apply',args)
  const get = async id => (await (await owner('/agents/api/approvals/'+id)).json()).approval
  const decide = async ({id,revision,summary_sha256}) => (await (await owner('/agents/api/approvals/'+id+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()).approval
  const page = async path => (await (await owner(path)).text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')
  const wait = async args => { const answer = await apply(args); assert.equal(answer.code,'approval_required'); return {...await get(answer.approval.id),request:answer.business_request?.arguments} }

  await policy()
  const running = (await apply(ad('running',50,{endDate:day(2)}))).campaign
  await policy(false,{...long,rules:[...long.rules,{id:'standard',class:'standard',do:'approval',approver:['sponsor'],wait:'P30D'}]})
  const last = day(1), short = ad('short',20,{startDate:day(1),endDate:last}), a = await wait(short), b = await wait(ad('late-start',20,{startDate:day(1),endDate:day(6)}))
  const c = await wait({op:'change',id:running.id,revision:1,set:{endDate:day(3)},idempotency_key:'extend'}), open = await wait(ad('no-end',20,{startDate:day(1),endDate:undefined}))
  // The last day still counts, and the first day has not passed.
  await move(1); await hour()
  assert.equal((await get(a.id)).state,'pending')
  assert.doesNotMatch(await page('/agents/approvals/'+b.id),/was to start on/)

  // The day after: the request is over for the owner, for the agent and for the Business, before anybody looks for it by the hour.
  await move(2)
  const [ended,again] = [await decide(a),await apply(short)]
  assert.deepEqual([ended.state,ended.code,again.code,again.last_day],['refused','last_day_passed','last_day_passed',last])
  assert.match(await page('/agents/approvals/'+a.id),new RegExp(`Refused: last day passed.*The last day of the ad .*short.* was ${last} \\(UTC\\), and it is over\\. Nothing was bought\\.`))
  assert.match(again.next,/ask again with new dates and a new idempotency_key/)
  assert.notEqual((await today(a.request)).state,'pending')
  assert.match(await page('/agents'),/Ended without your answer The last day of the ad/)
  // The others still wait. The page says that the first day is over, and the yes buys what was asked.
  assert.match(await page('/agents/approvals/'+b.id),/This ad was to start on \d{4}-\d\d-\d\d\. That day has passed\. A yes now buys it with the dates as asked, so it can still run for 5 days/)
  assert.equal((await decide(b)).state,'executed')
  assert.equal((await get(c.id)).state,'pending')
  await hour(); await hour()
  assert.deepEqual(mails.map(mail => mail.subject),['A request for an ad has ended'])

  // The extension ends after its own new last day. A request without a last day waits on.
  await move(4); await hour(); await hour()
  assert.deepEqual([(await get(c.id)).state,(await get(c.id)).code,(await get(open.id)).state,mails.length],['refused','last_day_passed','pending',2])
  assert.deepEqual(bought,['running','late-start'])

  // A yes on the last day counts.
  assert.equal((await decide(await wait(ad('edge',20,{startDate:day(0),endDate:day(0)})))).state,'executed')

  // The agent takes back what still waits. An answered request stays as it was answered.
  await policy(false,long)
  const back = (id,key) => apply({op:'take_back',request:id,idempotency_key:key})
  assert.deepEqual([(await back(open.id,'back')).state,(await back(open.id,'back')).state,(await back(b.id,'back-late')).code,(await back('nobody','back-none')).code],
    ['taken_back','taken_back','request_answered','unknown_request'])
  const taken = await decide(open)
  assert.deepEqual([taken.state,taken.code,bought.length],['refused','taken_back',3])
  assert.match(await page('/agents/approvals/'+open.id),/The agent took this request back before anyone answered it/)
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
    [`Last read spend · USD 12.00, read ${seen.network_state.as_of.slice(0,16).replace('T',' ')} UTC`])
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
