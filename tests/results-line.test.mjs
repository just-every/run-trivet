// One line per advert or letter, with orders that a payment tool posts to the signed order door of the built Worker.
// Only the ad network and the analytics tool are simulated. The signer follows standardwebhooks.com with node:crypto alone.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import { month } from './month.mjs'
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

function sender({send,origin}) {
  const door = (body,headers={}) => send(new Request(origin+'/api/orders',{method:'POST',body,headers:{'content-type':'application/json',...headers}}))
  const post = async (message,{by=key,at=Math.floor(Date.now()/1000),id='msg_'+randomBytes(6).toString('hex'),tamper=''}={}) => {
    const body = JSON.stringify(message)
    const response = await door(body+tamper,{'webhook-id':id,
      'webhook-timestamp':String(at),'webhook-signature':'v1,'+createHmac('sha256',by).update(`${id}.${at}.${body}`).digest('base64')})
    return [response.status,await response.json()]
  }
  const paid = data => post({type:'order.paid',data}), refunded = data => post({type:'order.refunded',data})
  const ok = [200,{recorded:true}], code = ([status,{error,field}]) => field ? [status,error,field] : [status,error]
  return {door,post,paid,refunded,ok,code}
}

test('orders posted by any payment tool make one line per advert or letter',async t=>{
  const state = {timeZone:'America/Los_Angeles',visits:{},requests:{}}
  const visits = analytics(state), settings = {}
  const edge = request => new URL(request.url).hostname === 'stats.example' ? visits(request) : network.fetch(request)
  const worker = await campaignWorker(t,edge,undefined,true,{settings})
  const {call,send,database,restart,origin} = worker
  const {door,post,paid,refunded,ok,code} = sender(worker)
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
    assert.equal(answer.omittedOrders,null)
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
    const money = (currency,received,refunded,kept,keptInherited=currency==='JPY'?'0':'0.00') => ({currency,received,refunded,kept,keptInherited})
    assert.deepEqual(row(of('search')),['100.00USD',40,3,3,2,1,0,'50.00USD'])
    // The renewal is on the line only through its first order.
    assert.deepEqual(of('search').money,[money('USD','350.00','0.00','350.00','50.00')])
    assert.deepEqual(['search','social','dublin','spring'].map(campaign=>of(campaign).inheritedPayments),[1,0,0,0])
    assert.deepEqual(row(of('social')),['90.00USD',90,0,2,1,0,1,'90.00USD'])
    assert.deepEqual(of('social').money,[money('USD','120.00','95.00','25.00')])
    assert.deepEqual(row(of('dublin')),['60.00EUR',0,0,2,2,0,0,'30.00EUR'])
    assert.deepEqual(of('dublin').money,[money('EUR','70.00','0.00','70.00'),money('JPY','9000','0','9000')])
    // Nobody told Trivet what the letter cost, so that and the cost of its buyer stay unknown.
    assert.deepEqual(row(of('spring')),[null,12,0,1,1,0,0,null])
    assert.match(of('spring').says,/^letter \/ spring: spend unknown.*12 visits; 0 requests; 1 paid order \(1 buyer\), received 25\.00 USD\. What one buyer cost is unknown\.$/)
    assert.deepEqual([answer.unknownSource.paidOrders,answer.unknownSource.buyers,answer.unknownSource.laterPayments,answer.unknownSource.inheritedPayments,answer.unknownSource.money],[2,1,1,0,[money('USD','130.45','0.00','130.45')]])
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

test('omitted labels reconcile separately as a refund is revised',async t=>{
  const settings = {TRIVET_ORDERS_KEY:secret(key),TRIVET_TIME_ZONE:'UTC'}
  const worker = await campaignWorker(t,undefined,'2027-02-28T12:00:00Z',false,{settings})
  const {paid,refunded,ok} = sender(worker)
  const read = (days=window) => worker.call('campaigns:read','results.read',days)
  const keptUSD = ({lines,omittedOrders}) => [...lines,omittedOrders].flatMap(row=>row.money)
    .reduce((sum,row)=>row.currency==='USD' ? sum+Number(row.kept) : sum,0)
  const orders = Array.from({length:201},(_,i)=>({orderId:'order-'+i,source:'letter',campaign:'label-'+String(i+1).padStart(3,'0'),
    paidAt:i<2?'2027-03-02':'2027-03-03',currency:'USD',amountMinor:1000}))
  for (const order of orders) assert.deepEqual(await paid(order),ok)
  assert.deepEqual(await paid({orderId:'loose',paidAt:'2027-03-10',currency:'USD',amountMinor:725}),ok)

  assert.deepEqual(await paid(orders[0]),ok)
  const small = await read({from:'2027-03-02',to:'2027-03-03'})
  assert.deepEqual(small.lines.map(line=>line.paidOrders),[1,1])
  assert.deepEqual([small.moreLines,small.omittedOrders.paidOrders,small.omittedOrders.money],[0,0,[]])
  assert.deepEqual([small.unknownSource.paidOrders,keptUSD(small),small.gaps],[0,20,[]])

  let answer = await read()
  assert.equal(answer.gaps.length,1)
  assert.equal(answer.unknownSource.orders.length,answer.unknownSource.paidOrders)
  const missing = orders.filter(order=>!answer.lines.some(line=>line.source===order.source && line.campaign===order.campaign))
  assert.equal(missing.length,1)
  const {orderId,campaign} = missing[0]
  for (const [refundRevision,refundedMinor,kept,total] of [[0,0,'10.00',2010],[1,1000,'0.00',2000],[2,400,'6.00',2006]]) {
    if (refundRevision) {
      assert.deepEqual(await refunded({orderId,currency:'USD',refundedMinor,refundRevision}),ok)
      answer = await read()
    }
    const {lines,moreLines,omittedOrders,unknownSource} = answer
    assert.deepEqual([lines.length,moreLines],[200,1])
    assert.ok(lines.every(line=>line.campaign!==campaign && line.paidOrders===1))
    const refundedInFull = Number(kept==='0.00')
    assert.deepEqual(omittedOrders,{paidOrders:1,buyers:1-refundedInFull,laterPayments:0,inheritedPayments:0,refundedInFull,
      money:[{currency:'USD',received:'10.00',refunded:(refundedMinor/100).toFixed(2),kept,keptInherited:'0.00'}]})
    assert.equal(keptUSD(answer),total)
    assert.deepEqual([unknownSource.paidOrders,unknownSource.money],[1,[{currency:'USD',received:'7.25',refunded:'0.00',kept:'7.25',keptInherited:'0.00'}]])
  }

  // A renewal in euros follows a first order from before the window to a label that is not listed either.
  assert.deepEqual(await paid({orderId:'zeta',source:'letter',campaign:'zeta',paidAt:'2027-02-20',currency:'USD',amountMinor:9900}),ok)
  assert.deepEqual(await paid({orderId:'zeta-2',firstOrderId:'zeta',paidAt:'2027-03-05',currency:'EUR',amountMinor:500}),ok)
  assert.deepEqual(await refunded({orderId:'zeta-2',currency:'EUR',refundedMinor:100}),ok)
  answer = await read()
  const euros = {currency:'EUR',received:'5.00',refunded:'1.00',kept:'4.00',keptInherited:'4.00'}
  assert.deepEqual([answer.moreLines,keptUSD(answer)],[2,2006])
  assert.deepEqual(answer.omittedOrders,{paidOrders:2,buyers:1,laterPayments:1,inheritedPayments:1,refundedInFull:0,
    money:[euros,{currency:'USD',received:'10.00',refunded:'4.00',kept:'6.00',keptInherited:'0.00'}]})

  // Extend the window to before the first message. Group known payments by currency and keep the coverage warning.
  for (const [campaign,currency,amountMinor] of [['spring','USD',325],['winter','JPY',900]])
    assert.deepEqual(await paid({orderId:campaign,source:'letter',campaign,paidAt:'2027-02-27',currency,amountMinor}),ok)
  const partial = await read({...window,from:'2027-02-27'})
  assert.ok(partial.gaps.length > answer.gaps.length)
  assert.deepEqual(partial.unknownSource,answer.unknownSource)
  assert.deepEqual([partial.moreLines,partial.omittedOrders.paidOrders,partial.omittedOrders.money],[4,4,[euros,
    {currency:'JPY',received:'900',refunded:'0',kept:'900',keptInherited:'0'},{currency:'USD',received:'13.25',refunded:'4.00',kept:'9.25',keptInherited:'0.00'}]])
})

const april = {from:'2025-04-01',to:'2025-05-01'}
async function shop(t,baseline) {
  const worker = await campaignWorker(t,undefined,undefined,false,{settings:{TRIVET_ORDERS_KEY:secret(key),TRIVET_TIME_ZONE:'UTC'}},baseline)
  const {paid,refunded,ok,code,post} = sender(worker)
  const pay = (orderId,campaign='321',amountMinor=10000,more={}) => paid({orderId,campaign,amountMinor,source:'letter',paidAt:'2025-04-11',currency:'USD',...more})
  const refund = (orderId,refundedMinor,refundRevision,extra) => refunded({orderId,currency:'USD',refundedMinor,refundRevision,...extra})
  const read = async (days=april) => (await worker.call('campaigns:read','results.read',days)).lines
  return {...worker,pay,refund,read,ok,code,post}
}

test('a revised cumulative refund flows through results to a separate saved comparison',async t=>{
  const {pay,refund,ok,read,call,owner,restart} = await shop(t)
  assert.deepEqual(await pay('one'),ok)
  assert.deepEqual(await pay('two'),ok)
  assert.deepEqual(await pay('three','455',17500),ok)
  assert.deepEqual(await refund('one',4000),ok)
  assert.deepEqual(await refund('one',1000),ok)
  assert.deepEqual(await refund('two',1000),ok)

  // Rebuild the sales file from individual receipts, reconciling it to the live line.
  const receipt = (n,campaign,id,amount) => [`C${n}`,`D${n}`,id,'',campaign,month.account,'2025-04-02','2025-04-06','2025-04-10','2025-04-11',n===3?175:100,amount,'USD'].join(',')
  async function save(firstRefund,supersedes) {
    const lines = await read(), line = lines.find(row=>row.campaign==='321')
    assert.deepEqual([line.paidOrders,line.money],[2,[{currency:'USD',received:'200.00',refunded:(firstRefund+10).toFixed(2),kept:(190-firstRefund).toFixed(2),keptInherited:'0.00'}]])
    const evidenceCsv = [month.evidenceCsv.split('\n')[0],receipt(1,321,'P1',100),receipt(1,321,'R1',-firstRefund),
      receipt(2,321,'P2',100),receipt(2,321,'R2',-10),receipt(3,455,'P3',175)].join('\n')
    const input = {...month,evidenceCsv,controlMicros:usd(76),
      historyCsv:[month.historyCsv.split('\n')[0],'321,Oak,36,10,100,2','455,Ash,40,10,100,1'].join('\n')}
    const {report} = await call('decisions:read','decision.compare',input)
    assert.equal(report.history.variance,0)
    for (const campaign of report.campaigns) {
      const live = lines.find(row=>row.campaign===campaign.campaign)
      assert.equal(campaign.net,usd(Number(live.money[0].kept)))
    }
    const answer = await call('decisions:write','decision.record',{...input,
      review:{calls:['321','455'].map(campaign=>({campaign,choice:'Retain'})),reasons:'Check receipts',revisit:'2025-09-01',supersedes},
      idempotency_key:crypto.randomUUID()})
    assert.ok(answer.id,answer.code)
    return answer.id
  }
  const original = await save(40)
  const correction = await refund('one',1000,1)
  await restart()
  const revised = await save(10,original)
  assert.deepEqual(correction,ok)
  assert.notEqual(original,revised)
  const {before,after} = await call('decisions:read','decision.list',{cursor:'reviews',decisionId:revised})
  for (const [snapshot,id,net] of [[before,original,150],[after,revised,180]]) {
    assert.equal(snapshot.id,id)
    assert.deepEqual(snapshot.campaigns.map(c=>[c.campaign,c.matchedNetMicros,c.spendMicros]),[['321',usd(net),usd(36)],['455',usd(175),usd(40)]])
    const page = await owner('/app?id='+id+'&step=4')
    assert.equal(page.status,200)
    const html = await page.text()
    assert.ok(html.includes('$'+net+'.00') && html.includes('$175.00'))
  }

  // A buyer from December comes back in January without a label. The money follows A until the payment brings its own.
  const exported = () => Promise.all([original,revised].map(async id=>{
    const page = await owner('/app?id='+id+'&csv=1')
    assert.match(page.headers.get('content-type'),/^text\/csv/)
    return page.text()
  }))
  const january = async () => Object.fromEntries((await read({from:'2026-01-01',to:'2026-02-01'}))
    .map(({campaign,buyers,laterPayments,inheritedPayments,money:[{kept,keptInherited}]})=>[campaign,[buyers,laterPayments,inheritedPayments,kept,keptInherited]]))
  const saved = await exported(), again = label=>pay('january',label,12000,{paidAt:'2026-01-20',firstOrderId:'december',...(label ? {} : {source:null})})
  assert.deepEqual(await pay('december','A',1500,{paidAt:'2025-12-10'}),ok)
  assert.deepEqual(await pay('direct','A',2500,{paidAt:'2026-01-12'}),ok)
  assert.deepEqual(await pay('control','B',8000,{paidAt:'2026-01-12'}),ok)
  assert.deepEqual(await again(null),ok)
  assert.deepEqual(await refund('january',2000),ok)
  assert.deepEqual(await january(),{A:[1,1,1,'125.00','100.00'],B:[1,0,0,'80.00','0.00']})
  assert.deepEqual(await again('B'),ok)
  assert.deepEqual(await january(),{A:[1,0,0,'25.00','0.00'],B:[1,1,0,'180.00','0.00']})
  assert.deepEqual(await exported(),saved)
})

test('refund revisions survive missing payment, zero, late messages and concurrent writes',async t=>{
  const {pay,refund,ok,code,read,restart,post,database,call} = await shop(t)
  const id = 'private-order-reference', conflict = [409,'order_conflict']
  const current = async () => {
    const [line] = await read()
    return [line.paidOrders,line.buyers,line.money[0].refunded]
  }
  for (const revision of [null,false,'1',0,-1,1.5,Number.MAX_SAFE_INTEGER+1])
    assert.deepEqual(code(await refund(id,100,revision)),[400,'invalid_order','refundRevision'])
  const message = {type:'order.refunded',data:{orderId:id,currency:'USD',refundedMinor:5000,refundRevision:2}}
  assert.deepEqual(code(await post(message,{tamper:' '})),[401,'invalid_signature'])
  assert.deepEqual(code(await post({...message,refundRevision:3})),[400,'invalid_order','refundRevision'])
  assert.deepEqual(code(await refund(id,100,1,{customer:'x'})),[400,'invalid_order','customer'])
  assert.deepEqual(await post(message),ok)
  assert.deepEqual(code(await pay(id,'321',4000)),conflict)
  assert.deepEqual(await refund(id,0,3),ok)
  await restart()
  assert.deepEqual(code(await refund(id,5000)),conflict)
  assert.deepEqual(code(await post(message)),conflict)
  assert.deepEqual(await pay(id),ok)
  assert.deepEqual(await pay(id),ok)
  assert.deepEqual(code(await pay(id,'455')),conflict)
  assert.deepEqual(code(await pay(id,'321',11000)),conflict)
  assert.deepEqual(await current(),[1,1,'0.00'])
  assert.deepEqual(code(await refund(id,10001,4)),conflict)
  assert.deepEqual(code(await refund(id,100,4,{currency:'EUR'})),conflict)
  assert.deepEqual(code(await refund(id,-1,4)),[400,'invalid_order','refundedMinor'])
  assert.deepEqual(await refund(id,10000,4),ok)
  assert.deepEqual(await current(),[1,0,'100.00'])
  assert.deepEqual(await refund(id,1000,7),ok)
  assert.deepEqual(await refund(id,1000,7),ok)
  for (const args of [[1000],[5000],[5000,6],[1000,6],[5000,7]])
    assert.deepEqual(code(await refund(id,...args)),conflict)
  assert.deepEqual(await current(),[1,1,'10.00'])
  const race = await Promise.all([refund(id,2000,8),refund(id,3000,9),refund(id,5000)])
  assert.ok([200,409].includes(race[0][0]))
  assert.deepEqual(race[1],ok)
  assert.deepEqual(code(race[2]),conflict)
  assert.deepEqual(await current(),[1,1,'30.00'])
  const tie = await Promise.all([refund(id,4000,10),refund(id,2000,10)])
  assert.deepEqual(tie.map(([status])=>status).sort(),[200,409])
  await restart()
  assert.deepEqual(await current(),[1,1,tie[0][0]===200?'40.00':'20.00'])
  assert.equal((await call('decisions:read','results.read',april)).code,'insufficient_scope')
  assert.ok(!JSON.stringify((await (await database()).prepare('SELECT * FROM trivet_orders').all()).results).includes(id))
})

// Set TRIVET_PARENT_42 to the original built dist/server to exercise both binaries.
test('migration and rollback preserve revised orders while other orders still accept legacy totals',async t=>{
  const server = process.env.TRIVET_PARENT_42
  const at = spec.migrations.findIndex(m=>m.name==='0038_refund_revision.sql')
  assert.ok(at>0)
  const {restart,database,pay,refund,ok,read,code} = await shop(t,server && {server,migrations:spec.migrations.slice(0,at)})
  assert.deepEqual(await pay('A'),ok)
  assert.deepEqual(await refund('A',4000),ok)
  if (server) {
    const db = await database()
    for (const {sql} of spec.migrations.slice(at)) await db.batch(splitSqlStatements(sql).map(s=>db.prepare(s)))
    await restart()
  }
  assert.deepEqual(await refund('A',1000),ok)
  assert.equal((await read())[0].money[0].refunded,'40.00')
  assert.deepEqual(await refund('A',1000,1),ok)
  await restart(server)
  if (server) assert.deepEqual(code(await refund('A',2000,2)),[400,'invalid_order','refundRevision'])
  assert.deepEqual(code(await refund('A',5000)),[409,'order_conflict'])
  assert.equal((await read())[0].money[0].refunded,'10.00')
  assert.deepEqual(await pay('B'),ok)
  assert.deepEqual(await refund('B',1000),ok)
  await restart()
  assert.deepEqual(code(await refund('A',4000,1)),[409,'order_conflict'])
  assert.equal((await read())[0].money[0].refunded,'20.00')
  assert.deepEqual(await refund('A',2000,2),ok)
  assert.equal((await read())[0].money[0].refunded,'30.00')
})
