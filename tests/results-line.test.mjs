// One line per advert or letter, with orders that a payment tool posts to the signed order door of the built Worker.
// Only the ad network and the analytics tool are simulated. The signer follows standardwebhooks.com with node:crypto alone.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import network from './ad-network.mjs'
import { campaignWorker, Response } from './campaign-worker.mjs'

const usd = amount => amount*1e6
const key = randomBytes(32), other = randomBytes(32), secret = bytes => 'whsec_'+bytes.toString('base64')
const window = {from:'2027-03-01',to:'2027-03-29'}

/** An analytics tool that answers Stats API v2 from {visits, requests} by source and campaign. */
function analytics(state) {
  return async request => {
    assert.equal(request.headers.get('authorization'),'Bearer read-key')
    if (state.down) return new Response('no',{status:503})
    const {site_id,metrics,date_range,dimensions,filters} = await request.json()
    assert.deepEqual([site_id,metrics,date_range],['shop.example',['visits'],[window.from,'2027-03-28']])
    const of = dimension => filters.find(filter=>filter[1]===dimension)?.[2][0]
    const rows = Object.entries(of('event:goal') ? of('event:goal') === 'request' ? state.requests : {} : state.visits)
      .map(([tag,count])=>[...tag.split('/'),count]).filter(([source])=>!of('visit:utm_source') || source===of('visit:utm_source'))
    const sums = new Map()
    for (const [source,campaign,count] of rows) {
      const name = dimensions ? dimensions[0]==='visit:utm_source' ? source : campaign : ''
      sums.set(name,(sums.get(name) ?? 0)+count)
    }
    if (!dimensions && !sums.size) sums.set('',0)
    return Response.json({results:[...sums].map(([name,count])=>({dimensions:dimensions ? [name] : [],metrics:[count]})),meta:{time_zone:state.timeZone}})
  }
}

test('orders posted by any payment tool make one line per advert or letter',async t=>{
  const state = {timeZone:'America/Los_Angeles',visits:{},requests:{}}
  const visits = analytics(state), settings = {}
  const edge = request => new URL(request.url).hostname === 'stats.example' ? visits(request) : network.fetch(request)
  const worker = await campaignWorker(t,edge,undefined,true,{settings})
  const {call,send,database,restart,origin} = worker
  const door = (body,headers={}) => send(new Request(origin+'/api/orders',{method:'POST',body,headers:{'content-type':'application/json',...headers}}))
  const post = async (message,{by=key,at=Math.floor(Date.now()/1000),id='msg_'+randomBytes(6).toString('hex'),tamper=''}={}) => {
    const body = JSON.stringify(message)
    const response = await door(body+tamper,{'webhook-id':id,
      'webhook-timestamp':String(at),'webhook-signature':'v1,'+createHmac('sha256',by).update(`${id}.${at}.${body}`).digest('base64')})
    return [response.status,await response.json()]
  }
  const paid = data => post({type:'order.paid',data}), refunded = data => post({type:'order.refunded',data})
  const ok = [200,{recorded:true}], code = ([status,{error,field}]) => field ? [status,error,field] : [status,error]
  const read = (args=window) => call('campaigns:read','results.read',args)
  const buy = async (key,currency='USD') => (await call('campaigns:write','campaign.apply',{op:'create',launch:true,idempotency_key:key,campaign:{
    key,name:key+' advert',currency,dailyBudgetMicros:usd(100),capMicros:usd(900),audience:{locations:['US']},
    creative:{headline:'Boiler service',body:'Book a visit.',destination:'https://shop.example/book'}}})).campaign

  await t.test('before anything is connected every figure is unknown and the owner’s one-time steps are named',async()=>{
    assert.deepEqual(code(await paid({})),[503,'orders_not_connected'])
    const search = await buy('search')
    network.deliver(search.networkId,'2027-03-02',{spendMicros:usd(100),clicks:4})
    network.setClock('2027-03-29T12:00:00.000Z','2027-03-27')
    const answer = await read(), [line] = answer.lines
    assert.deepEqual([line.campaign,line.spent,line.visits,line.requests,line.paidOrders,line.buyers,line.money,line.oneBuyerCost],
      ['search',[{currency:'USD',amount:'100.00'}],null,null,null,null,null,null])
    assert.equal(answer.unknownSource,null)
    assert.deepEqual([answer.connect.length,answer.window.timeZone],[3,'UTC'])
    assert.match(answer.connect[0],/TRIVET_ORDERS_KEY.*\/api\/orders/)
  })

  Object.assign(settings,{TRIVET_ORDERS_KEY:`${secret(other)} ${secret(key)}`,TRIVET_TIME_ZONE:'America/Los_Angeles',
    TRIVET_VISITS_URL:'https://stats.example',TRIVET_VISITS_KEY:'read-key',TRIVET_VISITS_SITE:'shop.example',TRIVET_VISITS_GOAL:'request'})
  await restart()
  const social = await buy('social'), dublin = await buy('dublin','EUR'), {source} = social
  network.deliver(social.networkId,'2027-03-05',{spendMicros:usd(90),clicks:9})
  network.deliver(dublin.networkId,'2027-03-06',{spendMicros:usd(60),clicks:3})
  Object.assign(state,{visits:{[source+'/search']:40,[source+'/social']:90,'letter/spring':12},requests:{[source+'/search']:3}})

  await t.test('the door takes only fresh, signed, well-formed orders and keeps nothing else',async()=>{
    const order = {orderId:'x1',paidAt:'2027-03-02',currency:'USD',amountMinor:100}
    const message = {type:'order.paid',data:order}
    assert.deepEqual(code(await post(message,{by:randomBytes(32)})),[401,'invalid_signature'])
    assert.deepEqual(code(await post(message,{at:Math.floor(Date.now()/1000)-600})),[401,'invalid_signature'])
    assert.deepEqual(code(await post(message,{tamper:' '})),[401,'invalid_signature'])
    assert.equal((await send(new Request(origin+'/api/orders'))).status,405)
    assert.equal((await door(JSON.stringify(message))).status,401)
    assert.deepEqual(code(await post({...message,pad:'x'.repeat(70000)})),[413,'body_too_large'])
    assert.deepEqual(await post({type:'customer.created',data:{email:'buyer@example.invalid'}}),[200,{recorded:false,ignored:true}])
    for (const [change,field] of [[{capmaign:'search'},'capmaign'],[{email:'buyer@example.invalid'},'email'],[{amountMinor:1.5},'amountMinor'],[{amountMinor:0},'amountMinor'],
      [{paidAt:'2027-03-02T10:00'},'paidAt'],[{paidAt:'2027-02-30'},'paidAt'],[{currency:'dollars'},'currency'],[{campaign:'search'},'source'],[{orderId:''},'orderId']])
      assert.deepEqual(code(await paid({...order,...change})),[400,'invalid_order',field])
    assert.deepEqual((await read()).lines[0].paidOrders,null)
    assert.equal((await (await database()).prepare('SELECT count(*) AS n FROM trivet_orders').first()).n,0)
  })

  await t.test('the line holds late, repeated and out-of-order messages, refunds, renewals, currencies and the company’s day',async()=>{
    const search = {source,campaign:'search'}, instant = (orderId,paidAt,amountMinor,more={}) => paid({orderId,paidAt,currency:'USD',amountMinor,...more})
    // The company is in Los Angeles. Its first day starts at 08:00 UTC and, after the clocks change, its last ends at 07:00 UTC.
    assert.deepEqual(await instant('feb','2027-03-01T07:59:59Z',99900,search),ok)
    assert.deepEqual(await instant('a1','2027-03-01T08:00:00Z',10000,search),ok)
    assert.deepEqual(await instant('a2','2027-03-28T23:30:00-07:00',20000,search),ok)
    assert.deepEqual(await instant('apr','2027-03-29T07:00:00Z',99900,search),ok)
    // The same order again, signed with the second key, and once more without its label.
    assert.deepEqual(await post({type:'order.paid',data:{orderId:'a1',paidAt:'2027-03-01T00:00:00-08:00',currency:'usd',amountMinor:10000,...search}},{by:other}),ok)
    assert.deepEqual(await instant('a1','2027-03-01T08:00:00Z',10000),ok)
    assert.deepEqual(code(await instant('a1','2027-03-01T08:00:00Z',10001,search)),[409,'order_conflict'])
    assert.deepEqual(code(await instant('a1','2027-03-01T08:00:00Z',10000,{source,campaign:'social'})),[409,'order_conflict'])
    // A renewal and a second purchase carry only the buyer's first order.
    assert.deepEqual(await instant('a1-2','2027-03-20',5000,{firstOrderId:'a1'}),ok)
    assert.deepEqual(await instant('old-2','2027-03-21',700,{firstOrderId:'long-ago'}),ok)
    // Refund totals: the refund before its payment, an older total after a newer one, and more than was paid.
    assert.deepEqual(await refunded({orderId:'s1',currency:'USD',refundedMinor:8000}),ok)
    assert.match((await read()).gaps.join(),/1 refunded order has no payment/)
    assert.deepEqual(await instant('s1','2027-03-06',8000,{source,campaign:'social'}),ok)
    assert.deepEqual(await instant('s2','2027-03-07',4000,{source,campaign:'social'}),ok)
    assert.deepEqual(await refunded({orderId:'s2',currency:'USD',refundedMinor:1500}),ok)
    assert.deepEqual(await refunded({orderId:'s2',currency:'USD',refundedMinor:500}),ok)
    assert.deepEqual(code(await refunded({orderId:'s2',currency:'USD',refundedMinor:4001})),[409,'order_conflict'])
    assert.deepEqual(code(await refunded({orderId:'s2',currency:'EUR',refundedMinor:1500})),[409,'order_conflict'])
    // One advert is paid for in euros and sold in both. A yen order has no decimals.
    assert.deepEqual(await paid({orderId:'d1',paidAt:'2027-03-08',currency:'EUR',amountMinor:7000,source,campaign:'dublin'}),ok)
    assert.deepEqual(await paid({orderId:'d2',paidAt:'2027-03-09',currency:'JPY',amountMinor:9000,source,campaign:'dublin'}),ok)
    // One order nobody can place, and one whose label arrives a day later.
    assert.deepEqual(await instant('u1','2027-03-10',12345),ok)
    assert.deepEqual(await instant('l1','2027-03-11',2500),ok)
    assert.equal((await read()).unknownSource.paidOrders,3)
    assert.deepEqual(await instant('l1','2027-03-11',2500,{source:'letter',campaign:'spring'}),ok)

    const answer = await read(), of = campaign => answer.lines.find(line=>line.campaign===campaign)
    const row = ({spent,visits,requests,paidOrders,buyers,laterPayments,refundedInFull,oneBuyerCost}) => [spent && spent.map(m=>m.amount+m.currency).join(),visits,requests,
      paidOrders,buyers,laterPayments,refundedInFull,oneBuyerCost && oneBuyerCost.amount+oneBuyerCost.currency]
    const money = (currency,received,refunded,kept) => ({currency,received,refunded,kept})
    assert.deepEqual(row(of('search')),['100.00USD',40,3,3,2,1,0,'50.00USD'])
    assert.deepEqual(of('search').money,[money('USD','350.00','0.00','350.00')])
    assert.deepEqual(row(of('social')),['90.00USD',90,0,2,1,0,1,'90.00USD'])
    assert.deepEqual(of('social').money,[money('USD','120.00','95.00','25.00')])
    assert.deepEqual(row(of('dublin')),['60.00EUR',0,0,2,2,0,0,'30.00EUR'])
    assert.deepEqual(of('dublin').money,[money('EUR','70.00','0.00','70.00'),money('JPY','9000','0','9000')])
    // Nobody told Trivet what the letter cost, so that and the cost of its buyer stay unknown.
    assert.deepEqual(row(of('spring')),[null,12,0,1,1,0,0,null])
    assert.match(of('spring').says,/^letter \/ spring: spend unknown.*12 visits; 0 requests; 1 paid order \(1 buyer\), received 25\.00 USD\. What one buyer cost is unknown\.$/)
    assert.equal(of('search').says,`"search advert" (${source} / search): spent 100.00 USD; 40 visits; 3 requests; 3 paid orders (2 buyers, 1 later payment), received 350.00 USD. One buyer cost 50.00 USD.`)
    assert.deepEqual([answer.unknownSource.paidOrders,answer.unknownSource.buyers,answer.unknownSource.laterPayments,answer.unknownSource.money],[2,1,1,[money('USD','130.45','0.00','130.45')]])
    assert.deepEqual([answer.connect,answer.window.timeZone],[[],'America/Los_Angeles'])
    assert.match(answer.definition,/does not prove that the advert caused it/)
    assert.match(answer.gaps.join(),/2 paid orders have no known source.*Spend from 2027-03-27 on can still change.*UTC days/)
  })

  await t.test('an unanswered source is unknown, never zero',async()=>{
    state.requests = {}
    let answer = await read()
    assert.deepEqual(answer.lines.map(line=>line.requests),answer.lines.map(()=>null))
    assert.match(answer.gaps.join(),/goal "request" was not counted once/)
    state.down = true
    network.failNext('spend')
    answer = await read()
    assert.ok(answer.lines.every(line=>line.visits===null && line.spent===null && line.oneBuyerCost===null && line.buyers>0))
    assert.match(answer.gaps.join(),/ad network gave no spend.*analytics tool gave no usable answer/)
    state.down = false
  })

  await t.test('the store holds no order ID or sender text, and Pause stops the read but not the orders',async()=>{
    const kept = JSON.stringify((await (await database()).prepare('SELECT * FROM trivet_orders').all()).results)
    for (const word of ['a1-2','long-ago','buyer','msg_']) assert.ok(!kept.includes(word))
    const reader = await worker.credential('campaigns:read')
    await worker.policy(true)
    assert.equal((await call(reader,'results.read',window)).code,'agents_paused')
    assert.deepEqual(await paid({orderId:'p1',paidAt:'2027-03-12',currency:'USD',amountMinor:1000,source,campaign:'search'}),ok)
    await worker.policy()
    assert.equal((await read()).lines.find(line=>line.campaign==='search').buyers,3)
    assert.equal((await call('decisions:read','results.read',window)).code,'insufficient_scope')
    assert.deepEqual((await read({from:'2027-03-01'})).field,'to')
    assert.equal((await read({from:'2027-03-02',to:'2027-03-02'})).code,'invalid_arguments')
  })

  await t.test('the sender in docs/results.md works as printed',async()=>{
    const source = (await readFile('docs/results.md','utf8')).match(/```js\n([\s\S]*?)```/)[1]
    const {sendOrder} = await import('data:text/javascript,'+encodeURIComponent(source))
    const sent = globalThis.fetch
    try {
      globalThis.fetch = (url,init) => send(new Request(url,init))
      await sendOrder(origin+'/api/orders',secret(key),'order.paid',{orderId:'doc',paidAt:'2027-03-12',currency:'USD',amountMinor:300,source:'letter',campaign:'spring'})
      await assert.rejects(sendOrder(origin+'/api/orders',secret(key),'order.paid',{orderId:'doc'}),/400/)
    } finally { globalThis.fetch = sent }
    assert.equal((await read()).lines.find(line=>line.campaign==='spring').buyers,2)
  })
})
