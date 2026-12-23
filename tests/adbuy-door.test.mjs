import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getPlatformProxy } from 'wrangler'
import { runnerImport } from 'vite'
import { ownerKeys, ownerBindings, ownerClaim } from '../node_modules/@runeditrun/rer/cli/hosted-owner.mjs'
import { CATALOGUE } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import setup from '../rer-setup.json' with {type:'json'}
import network from './ad-network.mjs'
import { openFromBusiness } from './business-open.mjs'
import { paired, person } from './paired.mjs'

// The only fake is the ad network, served over loopback HTTP as a real broker would be.
async function serve() {
  const patches = [], snapshots = [], statuses = [], replies = {POST:[],PATCH:[],GET:[]}
  const server = createServer(async (req,res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? Buffer.concat(chunks) : undefined
    if (req.method === 'PATCH') {
      const {expectedVersion,set} = JSON.parse(body)
      patches.push([req.url,expectedVersion,set])
    }
    if (req.method === 'GET' && snapshots.length && req.url === '/campaigns/'+snapshots[0].id) {
      res.writeHead(200,{'content-type':'application/json'})
      return res.end(JSON.stringify({campaign:snapshots.shift()}))
    }
    const answer = await network.fetch(new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,body}))
    if (req.url.endsWith('/status')) statuses.push(JSON.parse(body).status)
    if (replies[req.method]?.length) await replies[req.method].shift()()
    res.writeHead(answer.status,Object.fromEntries(answer.headers))
    res.end(Buffer.from(await answer.arrayBuffer()))
  })
  await new Promise(done => server.listen(0,'127.0.0.1',done))
  return {server,patches,snapshots,statuses,replies}
}

// Hold only the answer, after the broker has processed the request.
function holdReply(queue) {
  const sent = Promise.withResolvers(), release = Promise.withResolvers()
  queue.push(()=>{ sent.resolve(); return release.promise })
  return {
    async reached(call) { assert.equal(await Promise.race([sent.promise,call]),undefined,'request did not reach the network') },
    release:release.resolve,
  }
}

const campaign = {
  key:'spring-search',name:'Spring service visits',currency:'USD',dailyBudgetMicros:20000000,capMicros:300000000,
  startDate:'2027-03-01',audience:{locations:['US'],ageMin:25,keywords:['boiler service']},
  creative:{headline:'Boiler service this week',body:'Book a visit in two minutes.',destination:'https://example.com/book?ref=ad'},
}
const moneyHeld = {schema:'rer-agent-policy/1',catalogue:CATALOGUE,spend:{none:true},rules:[
  {id:'all',class:'*',do:'autonomous'},{id:'money',class:'money',do:'approval',approver:['sponsor'],wait:'PT1H'}]}

test('an agent buys, changes, reads back and stops paid campaigns under the owner’s approval and hard cap',async t=>{
  const path = await mkdtemp(join(tmpdir(),'trivet-adbuy-'))
  const {server,patches,snapshots,statuses,replies} = await serve()
  const keys = await ownerKeys(process.cwd(),{},person)
  const claim = setup.steps.find(s=>s.type==='owner-claim')
  const bindings = ownerBindings(keys,{claim,native:{},email:person.email})
  const {module:{agentDoor}} = await runnerImport('./src/trivet/agent.ts',{configFile:false})
  const {module:{authResponse,business}} = await runnerImport('./src/auth.server.ts',{configFile:false})
  const origin = bindings.RER_OWNER_CLAIM_APP_ORIGIN
  const openStore = () => getPlatformProxy({persist:{path},remoteBindings:false})
  let proxy = await openStore()
  t.after(async()=>{ server.close(); await proxy.dispose(); await rm(path,{recursive:true,force:true}) })
  const db = proxy.env.DB
  for (const {sql} of spec.migrations) await db.batch(splitSqlStatements(sql).map(s=>db.prepare(s)))
  let ads = {}
  const session = crypto.randomUUID(), installation = randomBytes(32).toString('hex')
  const env = () => ({...bindings,...ads,AUTH_ORIGIN:origin,SESSION_SECRET:session,INSTALLATION_KEY:installation,DB:proxy.env.DB})
  const {claimToken} = await ownerClaim({claim,hosted:{origin},keys,email:person.email})
  const claimed = await authResponse(new Request(origin+claim.path,{method:'POST',
    headers:{origin,'cf-connecting-ip':'192.0.2.4',host:new URL(origin).host,'content-type':'application/json'},
    body:JSON.stringify({token:claimToken,displayName:'Lee',returnTo:'/app'})}),env())
  assert.equal(claimed.status,303)
  const handle = req => new URL(req.url).pathname==='/api/rer/business-settings' ? business(env()).handle(req) : agentDoor(env(),[],req).handle(req)
  const {call,policy,bind} = paired(handle,origin,keys)
  await bind()
  await policy()
  const apply = args => call('campaigns:write','campaign.apply',{idempotency_key:crypto.randomUUID(),...args})
  const read = args => call('campaigns:read','campaign.read',args)

  // Not connected: nothing is sent and the refusal names what the owner must supply.
  let refused = await apply({op:'create',campaign})
  assert.equal(refused.code,'network_not_connected')
  assert.match(refused.message,/TRIVET_AD_NETWORK/)
  ads = {TRIVET_AD_NETWORK:'google'}
  refused = await apply({op:'create',campaign})
  assert.equal(refused.code,'network_not_connected')
  assert.ok(refused.needs.some(item=>/eligible Google Ads API Cloud project/.test(item)))
  assert.doesNotMatch(JSON.stringify(refused.needs),/developer token/i)
  assert.deepEqual((await read({from:'2027-03-01',to:'2027-03-02'})).reasons,['network_not_connected'])
  const waiting = await read({})
  assert.deepEqual([waiting.connected,waiting.source],[false,undefined])

  ads = {TRIVET_AD_NETWORK:'http',TRIVET_AD_NETWORK_URL:'http://127.0.0.1:'+server.address().port,TRIVET_AD_NETWORK_TOKEN:'test-only'}
  assert.equal((await read({from:'2027-03-01',to:'2027-03-02'})).status,'no_source')
  assert.equal((await call('campaigns:read','campaign.apply',{op:'create',campaign,idempotency_key:'x'})).code,'insufficient_scope')
  const bad = await apply({op:'create',campaign:{...campaign,dailyBudgetMicros:400000000}})
  assert.deepEqual([bad.code,bad.field],['invalid_arguments','campaign.dailyBudgetMicros'])
  const policyRefusal = await apply({op:'create',campaign:{...campaign,creative:{...campaign.creative,headline:'Guaranteed bookings'}}})
  assert.deepEqual([policyRefusal.code,policyRefusal.network_code,policyRefusal.field],['network_refused','ad_policy','creative.headline'])
  // A page can be labelled before anything is bought: the source is the one the first ad will carry.
  const before = await read({})
  assert.deepEqual([before.campaigns.length,before.connected,before.source],[0,true,'127.0.0.1'])

  // Create paused, autonomously under this policy; the destination carries the join keys.
  const createArgs = {op:'create',campaign,idempotency_key:crypto.randomUUID()}
  const created = await call('campaigns:write','campaign.apply',createArgs)
  assert.equal(created.state,'applied')
  const a = created.campaign
  assert.deepEqual([a.status,a.network_state.status,a.source,a.campaign,a.revision],['paused','paused','127.0.0.1','spring-search',1])
  const landing = new URL(network.campaign(a.networkId).creative.destination)
  assert.deepEqual([landing.searchParams.get('utm_source'),landing.searchParams.get('utm_medium'),landing.searchParams.get('utm_campaign'),landing.searchParams.get('ref')],
    ['127.0.0.1','paid','spring-search','ad'])
  assert.deepEqual(await call('campaigns:write','campaign.apply',createArgs),created)
  assert.equal(network.count(),1)

  // New money waits for the owner. Nothing reaches the network before approval.
  await policy(false,moneyHeld)
  const launchArgs = {op:'create',launch:true,campaign:{...campaign,key:'spring-social',name:'Spring social',capMicros:50000000,dailyBudgetMicros:25000000},
    idempotency_key:crypto.randomUUID()}
  const held = await call('campaigns:write','campaign.apply',launchArgs)
  assert.equal(held.code,'approval_required')
  assert.equal(network.count(),1)
  const opened = await openFromBusiness({db:proxy.env.DB,keys,origin,send:(path,init) => authResponse(new Request(origin+path,init),env())})
  const owner = (url,init={}) => handle(new Request(origin+url,{...init,headers:{cookie:opened,origin,'content-type':'application/json'}}))
  const approve = async (approvalId,value) => {
    const {approval} = await (await owner('/agents/api/approvals/'+approvalId)).json()
    assert.deepEqual(approval.summary.amount,{value,currency:'USD'})
    const approved = await owner('/agents/api/approvals/'+approvalId+'/approve',{method:'POST',body:JSON.stringify({revision:approval.revision,summary_sha256:approval.summary_sha256})})
    assert.equal(approved.status,200)
    return (await approved.json()).approval
  }
  await approve(held.approval.id,50)
  const launched = await call('campaigns:write','campaign.apply',launchArgs)
  assert.equal(launched.state,'applied',JSON.stringify(launched))
  const b = launched.campaign
  assert.equal(network.campaign(b.networkId).status,'active')

  // Spend and results by source and campaign over a [from,to) UTC window.
  network.deliver(a.networkId,'2027-03-01',{spendMicros:0})
  network.deliver(b.networkId,'2027-03-01',{spendMicros:18500000,impressions:900,clicks:31,conversions:2})
  network.deliver(b.networkId,'2027-03-02',{spendMicros:21004321,impressions:1100,clicks:40,conversions:3})
  network.deliver(b.networkId,'2027-03-04',{spendMicros:30000000,impressions:1200,clicks:44,conversions:1})
  network.setClock('2027-03-04T08:00:00.000Z','2027-03-03')
  const closed = await read({from:'2027-03-01',to:'2027-03-03'})
  assert.equal(closed.status,'complete')
  assert.equal(closed.as_of,'2027-03-04T08:00:00.000Z')
  assert.match(closed.definition,/what the ad platform credits to its ads by its own count, not what the ads caused/)
  const row = key => closed.rows.find(r=>r.campaign===key)
  assert.deepEqual([row('spring-social').source,row('spring-social').spendMicros,row('spring-social').clicks,row('spring-social').conversions,row('spring-social').spend],
    ['127.0.0.1',39504321,71,5,'39.50'])
  assert.equal(row('spring-search').spendMicros,0)
  assert.deepEqual(closed.totals,[{currency:'USD',spendMicros:39504321,spend:'39.50'}])
  assert.match(closed.historyCsv,new RegExp('^Campaign ID,Campaign,Cost,Clicks,Impressions,Conversions\\n'))
  assert.ok(closed.historyCsv.includes(b.networkId+',Spring social,39.504321,71,2000,5'))
  const open = await read({from:'2027-03-01',to:'2027-03-06'})
  assert.deepEqual([open.status,open.reasons,open.coverage.counted.to],['partial',['window_open','provisional'],'2027-03-04T08:00:00.000Z'])
  assert.equal(open.totals[0].spendMicros,50000000)
  // The network has sent nothing for 3 March yet. The read names that day, and alone it has no cost instead of a cost of 0.
  assert.deepEqual([closed.coverage.not_final,closed.coverage.not_reported],[[],[]])
  assert.deepEqual(open.coverage.not_final,['2027-03-03','2027-03-04'])
  // Spring social has spent its whole 50.00 cap, so that day cannot have cost it more.
  assert.deepEqual(open.coverage.not_reported.map(item=>[item.id,item.campaign,item.days]),[[a.id,'spring-search',['2027-03-03']]])
  const late = await read({from:'2027-03-03',to:'2027-03-04'})
  assert.deepEqual([late.status,late.reasons,late.totals,late.rows.map(r=>[r.spendMicros,r.spend,r.clicks])],
    ['partial',['provisional'],[],[[null,null,null],[null,null,null]]])
  assert.doesNotMatch(late.historyCsv,/Spring/)
  assert.deepEqual((await read({from:'2026-01-01',to:'2026-01-02'})).reasons,['no_campaign_in_window'])
  network.failNext('spend')
  const failed = await read({from:'2027-03-01',to:'2027-03-03'})
  assert.deepEqual([failed.status,failed.rows.length],['read_failed',0])

  // The hard cap: the network stopped at it; Trivet refuses to resume or to cap below spend.
  const capped = (await read({id:b.id})).campaign
  assert.deepEqual([capped.network_state.spentMicros,capped.capReached],[50000000,true])
  assert.equal((await apply({op:'pause',id:b.id})).campaign.status,'paused')
  assert.equal((await apply({op:'resume',id:b.id})).code,'cap_reached')
  assert.equal((await apply({op:'change',id:a.id,revision:1,set:{capMicros:1}})).code,'invalid_arguments')

  // Changes: a lower budget runs at once; a higher cap is new money and waits; a stale revision is refused.
  const lower = await apply({op:'change',id:a.id,revision:1,set:{dailyBudgetMicros:10000000}})
  assert.deepEqual([lower.state,lower.campaign.revision,network.campaign(a.networkId).dailyBudgetMicros],['applied',2,10000000])
  assert.equal((await apply({op:'change',id:a.id,revision:1,set:{name:'Old'}})).code,'revision_conflict')
  assert.equal((await apply({op:'change',id:a.id,revision:2,set:{capMicros:400000000}})).code,'approval_required')
  assert.equal(network.campaign(a.networkId).capMicros,300000000)
  await policy()

  // A write whose answer is lost stays pending until a read reconciles it with the network.
  network.failNext('status')
  const lost = await apply({op:'resume',id:a.id})
  assert.deepEqual([lost.state,lost.campaign.pending],['unknown','resume'])
  const reconciled = await read({id:a.id})
  assert.deepEqual([reconciled.resolved,reconciled.campaign.pending,reconciled.campaign.network_state.status],['resume',null,'active'])

  await t.test('an ad the network rejected is mended by changing its words, under the same cap',async()=>{
    const {id,networkId} = (await apply({op:'create',launch:true,campaign:{...campaign,key:'mended'}})).campaign
    const count = network.count()
    network.revise(networkId,{status:'rejected',review:'The headline makes a claim we cannot check.'})
    const rejected = await read({id})
    assert.deepEqual([rejected.read,rejected.campaign.status,rejected.campaign.network_state.status,rejected.campaign.network_state.review],
      ['complete','active','rejected','The headline makes a claim we cannot check.'])
    assert.match(rejected.next,/op change.*set\.creative/)
    const again = await apply({op:'resume',id})
    assert.deepEqual([again.code,again.next],['campaign_unconfirmed',rejected.next])
    const creative = {...campaign.creative,headline:'Boiler service near you'}
    const mended = await apply({op:'change',id,revision:1,set:{creative}})
    assert.deepEqual([mended.state,mended.campaign.revision,mended.campaign.capMicros,mended.campaign.network_state.status,network.campaign(networkId).creative.headline],
      ['applied',2,campaign.capMicros,'in_review',creative.headline])
    network.revise(networkId,{status:'active'})
    const running = await read({id})
    assert.deepEqual([running.next,running.campaign.network_state.status,running.campaign.drift,network.count()],[undefined,'active',[],count])
    // Any other disagreement still has to be settled first, and the refusal says how.
    network.revise(networkId,{status:'paused'})
    const unsettled = await apply({op:'change',id,revision:2,set:{name:'Mended'}})
    assert.equal(unsettled.code,'campaign_unconfirmed')
    assert.match(unsettled.next,/op pause/)
    assert.equal((await apply({op:'pause',id})).state,'applied')
    assert.equal((await apply({op:'change',id,revision:3,set:{name:'Mended'}})).state,'applied')
    assert.equal((await apply({op:'stop',id})).campaign.status,'stopped')
  })

  await t.test('a later end date that makes an ended campaign run again needs the authority of a resume',async()=>{
    const day = offset => new Date(Date.now()+offset*864e5).toISOString().slice(0,10)
    const held = {...moneyHeld,rules:[moneyHeld.rules[0],{...moneyHeld.rules[1],id:'live',class:'live'}]}
    const buy = async (key,endDate) => (await apply({op:'create',launch:true,campaign:{...campaign,key,startDate:day(-20),endDate}})).campaign
    const over = await buy('over',day(-3)), running = await buy('running',day(9)), cut = await buy('cut',day(9)), known = await buy('known',day(9))
    // The network ended two of them early. Trivet has read one of these since.
    for (const {networkId} of [cut,known]) network.revise(networkId,{endDate:day(-2)})
    assert.deepEqual((await read({id:known.id})).brokerConfiguration.differences,['endDate'])
    await policy(false,held)
    const later = (id,endDate = day(20)) => ({op:'change',id,revision:1,set:{endDate},idempotency_key:crypto.randomUUID()})
    const send = args => call('campaigns:write','campaign.apply',args)
    // Nothing starts again here, so nobody has to say yes.
    assert.equal((await send(later(running.id))).state,'applied')
    assert.equal((await send(later(over.id,day(-1)))).state,'applied')
    const page = async (args,ended) => {
      const waiting = await send(args)
      assert.equal(waiting.code,'approval_required',JSON.stringify(waiting))
      const {approval} = await (await owner('/agents/api/approvals/'+waiting.approval.id)).json()
      assert.ok(approval.summary.items.includes(`This campaign ended on ${ended}. The later end date makes its ads run again.`),JSON.stringify(approval.summary))
      const shown = approval.summary.items.join('\n')
      assert.match(shown,/After a yes · its ads run again/)
      assert.match(shown,/The ads can spend what is left of the hard lifetime cap of [A-Z]{3} [\d.]+/)
      return approval
    }
    const again = {...later(over.id),revision:2}, approval = await page(again,day(-1))
    assert.equal(network.campaign(over.networkId).endDate,day(-1))
    assert.equal((await owner('/agents/api/approvals/'+approval.id+'/approve',{method:'POST',body:JSON.stringify({revision:approval.revision,summary_sha256:approval.summary_sha256})})).status,200)
    assert.equal((await send(again)).state,'applied')
    assert.equal(network.campaign(over.networkId).endDate,day(20))
    await page(later(known.id),day(-2))
    // Trivet still believes this one runs. The read before the change shows that it ended, and nothing is sent.
    const unseen = await send(later(cut.id))
    assert.deepEqual([unseen.code,network.campaign(cut.networkId).endDate],['campaign_unconfirmed',day(-2)])
    assert.match(unseen.next,/Read the id, then send the change again/)
    await read({id:cut.id})
    await page(later(cut.id),day(-2))
    // This one ends while the read before the change is on its way. Policy was asked for an everyday change, so nothing is sent.
    await policy()
    const midnight = (Math.floor(Date.now()/864e5)+1)*864e5, last = await buy('last',day(0))
    t.mock.timers.enable({apis:['Date'],now:midnight-5000})
    await policy(false,held)
    replies.GET.push(() => t.mock.timers.setTime(midnight+5000))
    const passed = await send(later(last.id)), next = await send(later(last.id))
    t.mock.timers.reset()
    replies.GET.length = 0
    assert.deepEqual([passed.code,next.code,network.campaign(last.networkId).endDate],['campaign_unconfirmed','approval_required',day(0)],JSON.stringify([passed,next]))
    assert.equal((await apply({op:'stop',id:last.id})).campaign.status,'stopped')
    await policy()
    for (const {id} of [over,running,cut,known]) assert.equal((await apply({op:'stop',id})).campaign.status,'stopped')
  })

  await t.test('a lost cap reduction frees budget only on matching readback, once across restart',async()=>{
    const buy = async (key,capMicros) => (await apply({op:'create',launch:true,campaign:{...campaign,key,capMicros,dailyBudgetMicros:50000000}})).campaign
    const first = await buy('search',300000000), second = await buy('social',100000000)
    network.deliver(first.networkId,'2027-03-01',{spendMicros:39123456})
    network.deliver(second.networkId,'2027-03-01',{spendMicros:12765432})
    const id = first.id, before = network.campaign(first.networkId), count = patches.length
    assert.equal((await read({id})).campaign.headroomMicros,260876544)
    await policy(false,moneyHeld)
    const down = {op:'change',id,revision:1,set:{capMicros:232876544},idempotency_key:'reduce-search'}
    network.failNext('change')
    const unknown = await apply(down)
    assert.deepEqual([unknown.state,unknown.campaign.pendingChange,unknown.campaign.headroomMicros],
      ['unknown',{expectedVersion:before.version,set:down.set},null])
    const after = network.campaign(first.networkId)
    assert.equal(after.capMicros,down.set.capMicros)
    const stillPending = async snapshot => {
      snapshots.push(snapshot)
      const {resolved,campaign:c} = await read({id})
      assert.deepEqual([resolved,c.pending,c.revision,c.capMicros,c.headroomMicros],[null,'change',1,300000000,null])
      assert.deepEqual(c.pendingChange,unknown.campaign.pendingChange)
    }
    await stillPending(before)
    assert.equal((await read({id:second.id})).campaign.headroomMicros,87234568)
    await proxy.dispose()
    proxy = await openStore()
    assert.deepEqual(await apply(down),unknown)
    assert.equal((await apply({...down,idempotency_key:'another-change'})).code,'campaign_unconfirmed')
    await stillPending({...after,capMicros:after.capMicros+1})
    await stillPending({...after,version:before.version})
    await stillPending(after) // The broker has now reported two caps at version 2.
    assert.equal((await read({id})).campaign.uncertainty,'version_conflict')
    network.revise(first.networkId,down.set)
    assert.equal(network.campaign(first.networkId).version,'3')
    const {resolved,campaign:c} = await read({id})
    assert.deepEqual([resolved,c.pending,c.pendingChange,c.revision,c.capMicros,c.network_state.spentMicros,c.headroomMicros,c.drift],
      ['change',null,null,2,232876544,39123456,193753088,[]])
    assert.deepEqual(await apply(down),unknown)
    const repeat = await read({id})
    assert.deepEqual([repeat.resolved,repeat.campaign.revision],[null,2])
    const up = {op:'change',id:second.id,revision:1,set:{capMicros:167123456},idempotency_key:'increase-social'}
    const held = await apply(up)
    assert.equal(held.code,'approval_required')
    assert.equal(patches.length,count+1)
    await approve(held.approval.id,67.12)
    const raised = await apply(up)
    assert.equal(raised.state,'applied')
    assert.deepEqual(await apply(up),raised)
    const other = (await read({id:second.id})).campaign
    assert.deepEqual([other.revision,other.headroomMicros,c.capMicros+other.capMicros],[2,154358024,400000000])
    assert.deepEqual(patches.slice(count),[['/campaigns/'+first.networkId,'1',down.set],['/campaigns/'+second.networkId,'1',up.set]])
  })

  await t.test('a delayed pause acknowledgement cannot reopen a change confirmed during the pause',async()=>{
    await policy()
    const {id,networkId} = (await apply({op:'create',launch:true,campaign:{...campaign,key:'overlap'}})).campaign
    network.deliver(networkId,'2027-03-01',{spendMicros:37123456})
    const down = {op:'change',id,revision:1,set:{capMicros:211000000},idempotency_key:'overlap-down'}
    const count = patches.length
    network.failNext('change')
    const lost = await apply(down)
    assert.equal(lost.state,'unknown')
    const gate = holdReply(replies.POST)
    const pausing = apply({op:'pause',id})
    try {
      await gate.reached(pausing)
      const confirmed = await read({id})
      assert.deepEqual([confirmed.resolved,confirmed.campaign.revision],['change',2])
    } finally { gate.release() }
    const {campaign:paused} = await pausing
    assert.deepEqual([paused.status,paused.revision,paused.pending,paused.pendingChange,paused.headroomMicros],
      ['paused',3,null,null,173876544])
    await proxy.dispose()
    proxy = await openStore()
    const reopened = await read({id})
    assert.deepEqual([reopened.resolved,reopened.campaign.revision,reopened.campaign.headroomMicros],[null,3,173876544])
    assert.deepEqual(await apply(down),lost)
    assert.equal(patches.length,count+1)
  })

  for (const op of ['pause','resume']) for (const lost of [false,true]) {
    await t.test(`Stop survives a late ${op} ${lost ? 'failure' : 'success'} and exact retries`,async()=>{
      const key = `stop-${op}-${lost}`
      const {id,networkId} = (await apply({op:'create',launch:op==='pause',campaign:{...campaign,key}})).campaign
      const count = statuses.length, changes = patches.length
      const earlier = {op,id,idempotency_key:key+'-earlier'}
      const stop = {op:'stop',id,idempotency_key:key+'-stop'}
      const down = {op:'change',id,revision:1,set:{capMicros:211000000},idempotency_key:key+'-down'}
      network.deliver(networkId,'2027-03-01',{spendMicros:37123456})
      let reduction
      if (lost) {
        network.failNext('change')
        reduction = await apply(down)
        assert.equal(reduction.state,'unknown')
        network.failNext('status')
      }
      const gate = holdReply(replies.POST)
      const pending = apply(earlier)
      let stopped
      try {
        await gate.reached(pending)
        assert.equal(network.campaign(networkId).status,op==='pause'?'paused':'active')
        network.deliver(networkId,'2027-03-02',{spendMicros:2000000})
        stopped = await apply(stop)
        assert.equal(stopped.state,'applied')
      } finally { gate.release() }
      const late = await pending, c = stopped.campaign, actual = network.campaign(networkId)
      assert.equal(late.state,lost?'unknown':'applied')
      assert.deepEqual(late.campaign,c)
      assert.deepEqual([c.status,c.revision,c.network_state.status,c.network_state.version,c.network_state.spentMicros,c.network_state.capMicros],
        ['stopped',2,'stopped',actual.version,39123456,actual.capMicros])
      assert.equal(actual.status,'stopped')
      assert.deepEqual([c.pending,c.pendingChange,c.capMicros,c.headroomMicros],
        [lost?'change':null,lost?{expectedVersion:'1',set:down.set}:null,300000000,lost?null:260876544])
      await proxy.dispose()
      proxy = await openStore()
      assert.deepEqual((await read({})).campaigns.find(row=>row.id===id),c)
      const fresh = await read({id})
      assert.deepEqual([fresh.resolved,fresh.campaign.revision],[lost?'change':null,lost?3:2])
      const {resolved,campaign:again} = await read({id})
      assert.deepEqual([resolved,again.status,again.revision,again.pending,again.pendingChange,again.capMicros,again.headroomMicros,again.drift],
        [null,'stopped',fresh.campaign.revision,null,null,actual.capMicros,actual.capMicros-actual.spentMicros,[]])
      assert.deepEqual(await apply(earlier),late)
      assert.deepEqual(await apply(stop),stopped)
      if (lost) assert.deepEqual(await apply(down),reduction)
      assert.equal((await apply({...earlier,op:'stop'})).code,'idempotency_conflict')
      assert.equal((await call('campaigns:read','campaign.apply',earlier)).code,'insufficient_scope')
      assert.equal((await apply({op,id})).code,'campaign_stopped')
      assert.deepEqual(statuses.slice(count),[op==='pause'?'paused':'active','stopped'])
      assert.equal(patches.length,changes+Number(lost))
    })
  }

  await t.test('a cap acknowledgement after Stop commits the limit without replacing the stopped observation',async()=>{
    const {id,networkId} = (await apply({op:'create',launch:true,campaign:{...campaign,key:'stop-cap'}})).campaign
    const count = patches.length
    const down = {op:'change',id,revision:1,set:{capMicros:211000000},idempotency_key:'stop-cap-down'}
    const gate = holdReply(replies.PATCH)
    const changing = apply(down)
    let stopped
    try {
      await gate.reached(changing)
      network.deliver(networkId,'2027-03-01',{spendMicros:39123456})
      stopped = (await apply({op:'stop',id})).campaign
      assert.deepEqual([stopped.status,stopped.revision,stopped.headroomMicros],['stopped',2,null])
    } finally { gate.release() }
    const result = await changing, c = result.campaign
    assert.deepEqual(c.network_state,stopped.network_state)
    assert.deepEqual([c.status,c.revision,c.capMicros,c.headroomMicros,c.pending,c.drift],['stopped',3,211000000,171876544,null,[]])
    assert.deepEqual(await apply(down),result)
    assert.equal(patches.length,count+1)
  })

  await t.test('Stop readback keeps evidence of a cap reply lost during the read',async()=>{
    const {id} = (await apply({op:'create',launch:true,campaign:{...campaign,key:'stop-read'}})).campaign
    const down = {op:'change',id,revision:1,set:{capMicros:211000000},idempotency_key:'stop-read-down'}
    const stop = {op:'stop',id,idempotency_key:'stop-read-stop'}
    const patch = holdReply(replies.PATCH)
    network.failNext('change')
    const changing = apply(down)
    let get, reading, lostStop, lostChange
    try {
      await patch.reached(changing)
      network.failNext('status')
      lostStop = await apply(stop)
      assert.equal(lostStop.campaign.pending,'stop')
      get = holdReply(replies.GET)
      reading = read({id})
      await get.reached(reading)
      patch.release()
      lostChange = await changing
      assert.deepEqual([lostChange.state,lostChange.campaign.pending],['unknown','stop'])
    } finally { patch.release(); get?.release() }
    const {resolved,campaign:c} = await reading
    assert.deepEqual([resolved,c.status,c.revision,c.pending,c.pendingChange,c.headroomMicros],
      ['stop','stopped',2,'change',{expectedVersion:'1',set:down.set},null])
    const fresh = await read({id})
    assert.deepEqual([fresh.resolved,fresh.campaign.status,fresh.campaign.revision,fresh.campaign.capMicros],['change','stopped',3,211000000])
    assert.deepEqual(await apply(stop),lostStop)
    assert.deepEqual(await apply(down),lostChange)
  })

  for (const lost of ['neither','first','second']) {
    await t.test(`two approved increases survive Stop and a delayed first reply (lost: ${lost})`,async()=>{
      await policy()
      const key = 'ordered-'+lost
      const {id,networkId} = (await apply({op:'create',launch:true,campaign:{...campaign,key},idempotency_key:key})).campaign
      const count = patches.length, statusCount = statuses.length
      await policy(false,moneyHeld)
      const first = {op:'change',id,revision:1,set:{capMicros:400000000,dailyBudgetMicros:30000000},idempotency_key:key+'-first'}
      const outdated = {op:'change',id,revision:1,set:{capMicros:350000000},idempotency_key:key+'-outdated'}
      const second = {op:'change',id,revision:2,set:{capMicros:450000000},idempotency_key:key+'-second'}
      const stop = {op:'stop',id,idempotency_key:key+'-stop'}
      const a = await apply(first), b = await apply(outdated)
      assert.deepEqual([a.code,b.code,patches.length],['approval_required','approval_required',count])
      const gate = holdReply(replies.PATCH)
      if (lost==='first') network.failNext('change')
      const approving = approve(a.approval.id,100)
      let stale, newer, stopped
      try {
        await gate.reached(approving)
        stale = network.campaign(networkId)
        assert.equal(stale.capMicros,400000000)
        network.deliver(networkId,'2027-03-01',{spendMicros:39123456})
        // The first PATCH landed. The old +50 approval cannot silently
        // become a reduction or accept a different daily budget.
        const refused = await approve(b.approval.id,50)
        assert.deepEqual([refused.state,refused.code,patches.length],['refused','approval_evidence_changed',count+1])
        const pending = (await read({createKey:key})).campaign
        assert.deepEqual([pending.pending,pending.headroomMicros,pending.revision],['change',null,1])
        const fresh = await read({id})
        assert.deepEqual([fresh.resolved,fresh.campaign.revision],['change',2])
        const replacement = await apply(second)
        assert.equal(replacement.code,'approval_required')
        if (lost==='second') network.failNext('change')
        assert.equal((await approve(replacement.approval.id,50)).state,'executed')
        newer = await apply(second)
        assert.equal(newer.state,lost==='second'?'unknown':'applied')
        stopped = await apply(stop)
        assert.equal(stopped.state,'applied')
      } finally { gate.release() }
      await approving
      const late = await apply(first), c = stopped.campaign
      assert.equal(late.state,lost==='first'?'unknown':'applied')
      assert.deepEqual(late.campaign,c)
      assert.deepEqual([c.status,c.network_state.status,c.network_state.capMicros,c.network_state.spentMicros,c.dailyBudgetMicros],
        ['stopped','stopped',450000000,39123456,30000000])
      assert.deepEqual([c.revision,c.capMicros,c.pendingChange,c.headroomMicros],lost==='second'
        ? [3,400000000,{expectedVersion:'2',set:second.set},null] : [4,450000000,null,410876544])
      await proxy.dispose()
      proxy = await openStore()
      assert.deepEqual((await read({})).campaigns.find(row=>row.id===id),c)
      for (const snapshot of [stale,{...stale,spentMicros:39123456},{...network.campaign(networkId),spentMicros:0}]) {
        snapshots.push(snapshot)
        const result = await read({id})
        const reason = snapshot.version===c.network_state.version ? 'spend_regression' : 'stale_version'
        assert.deepEqual([result.read,result.reasons,result.resolved],['read_failed',[reason],null])
        assert.deepEqual(result.campaign,{...c,uncertainty:reason,capReached:null,headroomMicros:null,effectiveHeadroomMicros:null})
      }
      const {resolved,campaign:fresh} = await read({id})
      assert.equal(resolved,lost==='second'?'change':null)
      assert.deepEqual([fresh.status,fresh.revision,fresh.capMicros,fresh.dailyBudgetMicros,fresh.headroomMicros,fresh.pending,fresh.drift],
        ['stopped',4,450000000,30000000,410876544,null,[]])
      assert.deepEqual(await apply(first),late)
      assert.deepEqual(await apply(second),newer)
      assert.deepEqual(await apply(stop),stopped)
      assert.equal((await apply({op:'resume',id})).code,'campaign_stopped')
      assert.equal((await apply({...second,revision:4,idempotency_key:key+'-again'})).code,'campaign_stopped')
      assert.equal(network.campaign(networkId).status,'stopped')
      assert.deepEqual(statuses.slice(statusCount),['stopped'])
      assert.deepEqual(patches.slice(count),[['/campaigns/'+networkId,'1',first.set],['/campaigns/'+networkId,'2',second.set]])
    })
  }

  await t.test('an approved increase acknowledged after Stop uses the stopped spend',async()=>{
    await policy()
    const {id,networkId} = (await apply({op:'create',launch:true,campaign:{...campaign,key:'late-up'}})).campaign
    const count = patches.length
    await policy(false,moneyHeld)
    const up = {op:'change',id,revision:1,set:{capMicros:400000000},idempotency_key:'late-up-change'}
    const held = await apply(up)
    assert.equal(held.code,'approval_required')
    const gate = holdReply(replies.PATCH)
    const approving = approve(held.approval.id,100)
    let stopped
    try {
      await gate.reached(approving)
      network.deliver(networkId,'2027-03-01',{spendMicros:39123456})
      stopped = (await apply({op:'stop',id})).campaign
      assert.deepEqual([stopped.status,stopped.revision,stopped.headroomMicros],['stopped',2,null])
    } finally { gate.release() }
    await approving
    const {campaign:c} = await apply(up)
    assert.deepEqual(c.network_state,stopped.network_state)
    assert.deepEqual([c.status,c.revision,c.capMicros,c.headroomMicros,c.pendingChange],['stopped',3,400000000,360876544,null])
    assert.equal(patches.length,count+1)
  })

  await t.test('an overlapping reduction cannot turn a standard edit into unapproved new money',async()=>{
    await policy()
    const {id,networkId} = (await apply({op:'create',launch:true,campaign:{...campaign,key:'overlap-money'},idempotency_key:'overlap-money'})).campaign
    const count = patches.length
    await policy(false,moneyHeld)
    const gate = holdReply(replies.PATCH)
    const reducing = apply({op:'change',id,revision:1,set:{capMicros:200000000}})
    try {
      await gate.reached(reducing)
      const edit = {op:'change',id,revision:1,set:{capMicros:250000000}}
      assert.equal((await apply(edit)).code,'revision_conflict')
      assert.equal((await read({createKey:'overlap-money'})).campaign.headroomMicros,null)
      assert.equal((await read({id})).resolved,'change')
      assert.equal((await apply({...edit,revision:2})).code,'approval_required')
    } finally { gate.release() }
    const {campaign:c} = await reducing
    assert.deepEqual([c.revision,c.capMicros,network.campaign(networkId).capMicros,patches.length],[2,200000000,200000000,count+1])
  })

  await t.test('a version refusal releases only the attempted change',async()=>{
    await policy()
    const {id,networkId} = (await apply({op:'create',launch:true,campaign:{...campaign,key:'version-refusal'}})).campaign
    const stale = network.campaign(networkId)
    await apply({op:'pause',id})
    snapshots.push(stale)
    const change = {op:'change',id,revision:2,set:{capMicros:250000000}}
    const count = patches.length
    assert.equal((await apply(change)).code,'campaign_unconfirmed')
    assert.equal(patches.length,count)
    // A real version race between a good preflight and dispatch still releases the reservation.
    replies.GET.push(()=>network.revise(networkId,{}))
    const refused = await apply(change)
    assert.equal(patches.length,count+1)
    assert.deepEqual([refused.code,refused.network_code],['network_refused','version_conflict'])
    const c = (await read({})).campaigns.find(row=>row.id===id)
    assert.deepEqual([c.revision,c.pending,c.pendingChange,c.headroomMicros],[2,null,null,300000000])
    assert.equal((await apply(change)).campaign.capMicros,250000000)
  })

  await t.test('an expired network token is named, with what goes on meanwhile and what the owner does',async()=>{
    const {TRIVET_AD_NETWORK_TOKEN} = ads
    ads.TRIVET_AD_NETWORK_TOKEN = 'expired token'
    for (const answer of [await read({id:b.id}),await read({from:'2027-03-01',to:'2027-03-02'}),await apply({op:'pause',id:b.id}),await apply({op:'create',campaign:{...campaign,key:'after-expiry'}})]) {
      assert.match(answer.needs[0],/^TRIVET_AD_NETWORK_TOKEN/)
      assert.match(answer.detail ?? answer.message,/keep running and spending/)
      assert.equal(answer.code ?? answer.reasons[0],'network_refused')
    }
    ads.TRIVET_AD_NETWORK_TOKEN = TRIVET_AD_NETWORK_TOKEN
    assert.equal((await read({id:b.id})).read,'complete')
    assert.equal((await read({})).campaigns.some(row=>row.campaign==='after-expiry'),false)
  })

  // Pause and stop never wait for anyone, even under a policy that holds everything else.
  await policy(false,{...moneyHeld,rules:[{id:'all',class:'*',do:'approval',approver:['sponsor'],wait:'PT1H'},{id:'std',class:'standard',do:'autonomous'}]})
  const stopped = await apply({op:'stop',id:a.id})
  assert.deepEqual([stopped.state,network.campaign(a.networkId).status],['applied','stopped'])
  assert.equal((await apply({op:'resume',id:a.id})).code,'campaign_stopped')
  await policy(true)
  assert.equal((await apply({op:'pause',id:b.id})).code,'agents_paused')
})
