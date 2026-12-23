// A purchase whose answer was lost: closed after a day of lookups that found nothing, looked for on, and counted again when it turns up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { campaign, held, hold, movedClock } from './campaign-review.mjs'
import { campaignWorker } from './campaign-worker.mjs'

const usd = amount => amount*1e6
const day = n => new Date(Date.now()+n*864e5).toISOString().slice(0,10)

test('a lost purchase is closed after a day, looked for on, and counts again at once when it turns up',async t => {
  const clock = movedClock(t), writes = [], mails = [], hidden = new Set(), odd = new Set()
  let down = false
  const {call,policy,owner,restart,hour,database,origin,send} = await campaignWorker(t,async request => {
    const url = new URL(request.url)
    if (url.origin === 'https://api.resend.com') { mails.push(await request.json()); return Response.json({id:'mail-'+mails.length}) }
    assert.equal(url.origin,'https://broker.invalid')
    if (request.method !== 'GET') writes.push(url.pathname)
    const asked = url.searchParams.get('requestId')
    if (asked && down) return new Response('{}',{status:503})
    if (asked && hidden.has(asked)) return Response.json({campaigns:[]})
    const answer = await network.fetch(request), body = await answer.json()
    if (asked && odd.has(asked)) body.campaigns[0].currency = 'EUR'
    return Response.json(body,{status:answer.status})
  },clock.instant,true,{settings:{MAIL_PROVIDER:'resend',MAIL_FROM:'Trivet <trivet@example.invalid>',MAIL_API_KEY:'synthetic'}})
  const apply = args => call('campaigns:write','campaign.apply',args), read = args => call('campaigns:read','campaign.read',args)
  const create = (key,cap) => ({op:'create',launch:true,idempotency_key:key,campaign:{...campaign,key,name:key,dailyBudgetMicros:usd(1),capMicros:usd(cap),startDate:day(0),endDate:day(40)}})
  const bought = {}
  const lose = async (key,cap) => {
    network.failNext('create')
    const answer = await apply(bought[key] = create(key,cap))
    assert.equal(answer.state,'unknown')
    hidden.add(answer.campaign.id)
    return answer.campaign.id
  }
  const close = (id,key) => apply({op:'close',id,idempotency_key:key})
  const money = async () => { const {commitments:[row],outsideTrivet} = await read({}); return [row.openCapMicros,row.closedAsLost?.capMicros ?? 0,outsideTrivet.leftMicros ?? outsideTrivet.leftAtLeastMicros] }
  const unconfirmed = async () => { const {commitments:[row]} = await read({}); return [row.unconfirmedPurchases,row.unconfirmedCapMicros] }
  const page = async (path = '/app?campaigns') => (await (await owner(path)).text()).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')
  const press = (id,init = {}) => owner('/app?close='+id,{method:'POST',...init})
  const outside = {source:'Flyers',through:day(0),spentMicros:0,promisedMicros:0,limitMicros:usd(500)}
  for (const month of new Set([day(0).slice(0,7),day(3).slice(0,7)])) await call('budgets:write','budget.save',{idempotency_key:'budget-'+month,
    proposal:{month,newSpendMicros:0,currency:'USD',rationale:'The month.',outside:{...outside,through:month === day(0).slice(0,7) ? day(0) : month+'-01'}}})

  const a = await lose('first',100), b = await lose('second',40), c = await lose('third',20)
  assert.deepEqual(await money(),[usd(160),0,usd(340)])
  assert.deepEqual(await unconfirmed(),[3,usd(160)])
  // Nothing is known before a lookup, and a lookup that fails says nothing.
  down = true
  assert.equal((await read({id:a})).lookups,undefined)
  down = false
  assert.equal((await close(a,'early')).code,'campaign_unconfirmed')
  const {lookups} = await read({id:a})
  assert.deepEqual([lookups.count,Date.parse(lookups.closeFrom)-Date.parse(lookups.foundNothingSince)],[1,864e5])
  const early = await close(a,'early-again')
  assert.deepEqual([early.code,early.close_from],['campaign_unconfirmed',lookups.closeFrom])
  assert.equal((await press(b)).status,409)
  assert.match(await page(),/It can be closed as lost from/)

  // A day later. The hourly job has looked meanwhile, and the network still knows none of them.
  clock.move(12*36e5)
  await restart(); await policy(); await hour()
  assert.equal((await close(a,'half-a-day')).code,'campaign_unconfirmed')
  clock.move(37*36e5)
  await restart(); await hour()
  await policy(false,{...held,rules:[...held.rules,hold('standard')]})
  const waiting = await close(a,'close')
  assert.equal(waiting.code,'approval_required')
  // Another lookup does not end the request that waits.
  await hour()
  const path = '/agents/api/approvals/'+waiting.approval.id, {approval:{revision,summary_sha256,summary}} = await (await owner(path)).json()
  assert.match(summary.items.join('\n'),/What it cost stays unknown/)
  const yes = await (await owner(path+'/approve',{method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()
  assert.equal(yes.approval.state,'executed',JSON.stringify(yes))
  await policy()
  assert.deepEqual([(await close(a,'close')).state,(await close(a,'close-twice')).state],['closed','closed'])
  assert.deepEqual(await money(),[usd(60),usd(100),usd(440)])
  assert.deepEqual(await unconfirmed(),[2,usd(60)])
  // The cost stays unknown and nothing is bought again.
  const line = (await call('campaigns:read','results.read',{})).lines.find(row => row.campaign === 'first')
  assert.equal(line.spent,null)
  assert.equal((await apply(bought.first)).campaign.id,a)
  const listed = await read({cursor:'pending'})
  assert.deepEqual(listed.campaigns.map(row => [row.id,Boolean(row.closedAsLost)]).sort(),[[a,true],[b,false],[c,false]].sort())

  // The owner closes the others by hand. A lookup that fails closes nothing, and nobody can press without signing in.
  assert.match(await page(),/Close as lost/)
  down = true
  const refused = await press(b)
  assert.deepEqual([refused.status,/could not be asked just now/.test(await refused.text())],[409,true])
  down = false
  assert.equal((await send(new Request(origin+'/app?close='+b,{method:'POST',headers:{origin:'https://elsewhere.invalid'}}))).status,303)
  const pressed = await press(b)
  assert.deepEqual([pressed.status,pressed.headers.get('location')],[303,`/app?campaigns=${b}#${b}`])
  assert.equal((await press(c)).status,303)
  assert.deepEqual(await money(),[0,usd(160),usd(500)])
  assert.deepEqual(await unconfirmed(),[0,0])
  assert.match(await page(),/Closed as lost by .*Its cap is not counted and what it cost is unknown/)
  assert.doesNotMatch(await page(),/may or may not have been bought/)
  await hour()
  assert.deepEqual([mails.length,writes.filter(path => path === '/campaigns').length],[0,3])

  // The first turns up. The hourly job counts it again and tells the owner once.
  hidden.delete(a)
  await hour(); await hour()
  assert.deepEqual(await money(),[usd(100),usd(60),usd(400)])
  assert.equal(mails.length,1)
  assert.match(JSON.stringify(mails[0]),/has turned up.*"?first/)
  assert.match(mails[0].text,/If you do not want it, stop it\./)
  const {foundAgain} = await read({})
  assert.deepEqual(foundAgain.map(row => [row.id,row.name]),[[a,'first']])
  assert.match(await page(),/A purchase closed as lost has turned up: first .*may be running and costing money/)
  assert.equal((await read({id:a})).campaign.network_state.status,'active')
  assert.equal((await close(a,'again')).code,'campaign_unconfirmed')
  // An agent's own read finds the second, and an answer that does not match still counts the third.
  hidden.delete(b)
  assert.equal((await read({id:b})).campaign.foundAgain.closedAt !== undefined,true)
  hidden.delete(c); odd.add(c)
  await hour()
  assert.deepEqual(await money(),[usd(160),0,usd(340)])
  // The network named all three, so none of them may be missing.
  assert.deepEqual(await unconfirmed(),[0,0])
  assert.equal(mails.length,3)
  assert.equal((await (await database()).prepare('SELECT count(*) AS n FROM trivet_lost_purchases WHERE told_at IS NULL').first()).n,0)
  assert.equal(writes.filter(path => path === '/campaigns').length,3)
})

test('a closed purchase counts again when the network names it in an answer that cannot be used',async t => {
  const clock = movedClock(t), answers = new Map(), mails = []
  const {call,policy,owner,restart,hour} = await campaignWorker(t,async request => {
    const url = new URL(request.url)
    if (url.origin === 'https://api.resend.com') { mails.push(await request.json()); return Response.json({id:'mail-'+mails.length}) }
    const answer = await network.fetch(request), body = await answer.json(), change = answers.get(url.searchParams.get('requestId'))
    return Response.json(change ? {campaigns:change(body.campaigns)} : body,{status:answer.status})
  },clock.instant,true,{settings:{MAIL_PROVIDER:'resend',MAIL_FROM:'Trivet <trivet@example.invalid>',MAIL_API_KEY:'synthetic'}})
  const apply = args => call('campaigns:write','campaign.apply',args), read = args => call('campaigns:read','campaign.read',args)
  const odd = {
    two:([found]) => [found,{...found,id:'cmp-another'}],
    budget:([found]) => [{...found,dailyBudgetMicros:usd(11)}],
    note:([found]) => [{...found,review:'x'.repeat(5000)}],
    nothing:() => [null],
  }, ids = {}
  for (const key of Object.keys(odd)) {
    network.failNext('create')
    const {campaign:{id}} = await apply({op:'create',launch:true,idempotency_key:key,campaign:{...campaign,key,name:key,dailyBudgetMicros:usd(1),capMicros:usd(10),startDate:day(0),endDate:day(40)}})
    answers.set(ids[key] = id,() => [])
    await read({id})
  }
  clock.move(25*36e5); await restart(); await policy()
  const close = key => apply({op:'close',id:ids[key],idempotency_key:'close-'+key})
  // The look before a close hears it too, for an agent and for the owner.
  answers.set(ids.note,odd.note)
  assert.equal((await close('note')).state,'found')
  assert.equal((await owner('/app?close='+ids.note,{method:'POST'})).status,409)
  for (const key of ['two','budget','nothing']) assert.equal((await close(key)).state,'closed')
  const money = async () => { const {commitments:[row]} = await read({}); return [row.openCapMicros,row.closedAsLost?.capMicros ?? 0] }
  assert.deepEqual(await money(),[usd(10),usd(30)])

  answers.set(ids.two,odd.two)
  const answer = await read({id:ids.two})
  assert.deepEqual([answer.read,Boolean(answer.campaign.foundAgain)],['read_failed',true])
  answers.set(ids.budget,odd.budget); answers.set(ids.nothing,odd.nothing)
  await hour()
  // An answer that names no campaign says nothing.
  assert.deepEqual(await money(),[usd(30),usd(10)])
  assert.equal(mails.length,2)
  // Trivet has no network ID to stop it by, and says so.
  assert.equal((await apply({op:'stop',id:ids.two,idempotency_key:'stop-two'})).code,'campaign_unconfirmed')
  for (const mail of mails) assert.match(mail.text,/stop it at the network itself\. .*Trivet cannot stop it\./)
  assert.match(await (await owner('/app?campaigns')).text(),/stop it at the network itself\. .*Trivet cannot stop it\./)
})

test('a purchase that the network names in the very first lookup counts for good, also if later lookups find nothing',async t => {
  const clock = movedClock(t)
  let change = null
  const {call,policy,owner,restart} = await campaignWorker(t,async request => {
    const answer = await network.fetch(request)
    if (!change || !new URL(request.url).searchParams.has('requestId')) return answer
    return Response.json({campaigns:change((await answer.json()).campaigns)},{status:answer.status})
  },clock.instant,true)
  const apply = args => call('campaigns:write','campaign.apply',args), read = args => call('campaigns:read','campaign.read',args)
  network.failNext('create')
  const {campaign:{id}} = await apply({op:'create',launch:true,idempotency_key:'first',campaign:{...campaign,key:'first',name:'first',dailyBudgetMicros:usd(1),capMicros:usd(10),startDate:day(0),endDate:day(40)}})
  const unconfirmed = async () => (await read({})).commitments[0].unconfirmedPurchases
  assert.equal(await unconfirmed(),1)
  change = ([found]) => [found,{...found,id:'cmp-another'}]
  assert.equal((await read({id})).read,'read_failed')
  assert.equal(await unconfirmed(),0)
  assert.match(await (await owner('/app?campaigns')).text(),/The network named a campaign for this purchase that does not match it/)
  change = () => []
  await read({id})
  clock.move(25*36e5); await restart(); await policy()
  const refused = await apply({op:'close',id,idempotency_key:'close-first'})
  assert.deepEqual([refused.code,refused.close_from],['campaign_unconfirmed',undefined])
  assert.match(refused.message,/named a campaign for this purchase, so it is not lost/)
  const {commitments:[row]} = await read({})
  assert.deepEqual([row.openCapMicros,row.unconfirmedPurchases,row.closedAsLost],[usd(10),0,undefined])
})
