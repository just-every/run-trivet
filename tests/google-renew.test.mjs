import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import deploy from '../deploy.json' with {type:'json'}
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import { Response } from './campaign-worker.mjs'
import { account, february, march, name, reporting } from './google-reporting.mjs'

test('a delegated reader crosses expiry, loses a reply and reads closed and provisional windows',async t=>{
  const {checked,rpc,read,queries,issued,edge,audit,call} = await reporting(t)
  const listing = await rpc(checked,'tools/list')
  assert.deepEqual(listing.tools.map(tool=>tool.name),[name,'trivet.results.read'])
  const [tool] = listing.tools
  assert.match(tool.description,/offline OAuth/)
  assert.equal(tool.annotations.readOnlyHint,true)
  assert.doesNotMatch(JSON.stringify(tool.inputSchema),/oauth|secret|token|endpoint/i)
  assert.equal((await call('campaigns:write','campaign.read',february)).code,'insufficient_scope')
  assert.equal((await read({...february,account:'1112223333'})).code,'forbidden')
  assert.equal((await read({...february,currentMonth:true})).code,'invalid_arguments')
  assert.equal((await call(checked,'campaign.apply',{op:'stop',id:'0'.repeat(64),idempotency_key:'no'})).code,'insufficient_scope')
  assert.equal((await call('campaigns:write','campaign.apply',{op:'stop',id:'0'.repeat(64),idempotency_key:'no'})).code,'network_not_connected')
  assert.deepEqual([issued.length,queries.length],[0,0])

  edge.exchange = reply=>{ reply.expires_in = 1 }
  const first = await read()
  assert.deepEqual([first.status,first.month,first.spendMicros,first.comparison.controlMicros],
    ['complete',february.month,'7200000',7200000])
  await sleep(1100)
  edge.exchange = null
  // Discard a complete MCP reply. Restart the read, never a purchase.
  await (await checked('tools/call',{name,arguments:march})).arrayBuffer()
  const next = await read(march)
  assert.deepEqual([next.status,next.month,next.spendMicros,next.campaigns[0].id],['complete',march.month,'5300000','71'])
  assert.deepEqual(queries.map(q=>q.index),[1,1,1,2,2,2,3,3,3])
  assert.equal((await read({...february,daily:true})).daily.days[0].spendMicros,'7200000')
  const now = await read({account,currentMonth:true})
  assert.equal(now.provisional,true)
  assert.equal(now.month,now.extracted.slice(0,7))
  assert.equal(now.spendMicros,now.through?'5300000':null)
  assert.equal(now.comparison,undefined)
  assert.equal(issued.length,5)
  assert.equal((await call('decisions:read','workspace.snapshot',{})).comparisons,0)
  const completed = (await audit()).filter(row=>row.outcome==='done')
  assert.equal(completed.length,5)
  assert.ok(completed.every(row=>row.decision==='autonomous' && row.agent.id==='planner' &&
    row.scopes.join(' ')==='campaigns:read' && row.classes[0].class==='sensitive'))
})

test('simultaneous reports each own one bearer and never exchange a page or account',async t=>{
  const {edge,read,issued,queries,audit} = await reporting(t)
  const both = Promise.withResolvers()
  let overlap = false
  edge.exchange = async ()=>{
    if (issued.length===2) both.resolve(true)
    overlap = await Promise.race([both.promise,sleep(3000,false,{ref:false})])
  }
  const windows = await Promise.all([read(february),read(march)])
  assert.ok(overlap)
  assert.deepEqual(windows.map(r=>[r.month,r.spendMicros]),[['2024-02','7200000'],['2024-03','5300000']])
  assert.equal(issued.length,2)
  for (const index of [1,2]) {
    const pages = queries.filter(q=>q.index===index)
    assert.equal(pages.length,3)
    const month = query=>query.match(/segments.month = '(\d{4}-\d\d)-01'/)?.[1]
    assert.ok(month(pages[1].query))
    assert.equal(month(pages[1].query),month(pages[2].query))
  }
  assert.equal((await audit()).length,2)
})

test('only Search can repeat one identical page on 401, with a bounded fresh exchange',async t=>{
  const {edge,read,queries,issued,renewable,audit} = await reporting(t)
  const cursor = crypto.randomUUID()
  edge.search = (page,{pageToken,index})=>{
    const [row] = page.results
    if (!row.campaign) return
    page.totalResultsCount='2'
    if (!pageToken) {
      page.nextPageToken=cursor
      row.campaign.name='prefix '+renewable.TRIVET_GOOGLE_REFRESH_TOKEN
    } else if (index===1) return Response.json({error:issued[0]},{status:401})
    else {
      row.metrics.costMicros='0'
      row.campaign={id:'72',name:issued.join(' '),resourceName:'customers/'+account+'/campaigns/72',status:'REMOVED'}
    }
  }
  const result = await read()
  assert.deepEqual([result.status,result.pages,result.spendMicros,result.unavailable.name],['complete',2,'7200000',2])
  assert.deepEqual(queries.map(q=>q.index),[1,1,1,1,2])
  assert.equal(queries[3].query,queries[4].query)
  assert.ok(queries[3].pageToken===cursor && queries[4].pageToken===cursor)
  for (const [status,count] of [[401,2],[403,1]]) {
    const start=issued.length
    edge.search=()=>Response.json({error:issued.at(-1)},{status})
    assert.deepEqual((await read()).reasons,['access_denied'])
    assert.equal(issued.length-start,count)
  }
  await audit()
})

test('revoked, redirected and malformed refresh answers cannot reach Ads or disclose private data',async t=>{
  const {edge,read,issued,queries,renewable,audit} = await reporting(t)
  assert.equal((await read()).status,'complete')
  const secret = renewable.TRIVET_GOOGLE_CLIENT_SECRET
  const denied = ()=>Response.json({error:'invalid_grant',error_description:secret},{status:400})
  for (const exchange of [
    denied, ()=>Response.redirect('https://elsewhere.invalid/',307),
    ()=>new Response(secret,{status:503}), ()=>new Response(secret),
    ...[{access_token:''},{access_token:'bad\nvalue'},{token_type:'Basic'},{expires_in:0},
      {expires_in:'3600'},{scope:'unrelated'},{error:secret}].map(fields=>reply=>Response.json({...reply,...fields})),
  ]) {
    edge.exchange=exchange
    const count=issued.length
    const failure=await read(march)
    assert.deepEqual([failure.status,failure.reasons,failure.spendMicros,failure.campaigns],
      ['read_failed',[exchange===denied?'refresh_denied':'refresh_failed'],undefined,undefined])
    assert.equal(issued.length,count+1)
    assert.equal(queries.length,3)
  }
  edge.exchange=null
  for (const value of [...Object.values(renewable),encodeURIComponent(secret)].filter(v=>v!==account)) {
    edge.search=page=>{ if (page.results[0].campaign) page.results[0].campaign.name='reflected '+value }
    assert.equal((await read()).unavailable.name,1)
  }
  await audit()
})

test('both deployment paths declare private optional settings and incomplete or mixed modes send nothing',async t=>{
  const {settings,restart,read,fixed,renewable,queries,issued,edge} = await reporting(t)
  const fields = {TRIVET_AD_NETWORK:'google',...renewable,...fixed}
  for (const key of Object.keys(fields)) {
    assert.ok(deploy.secrets.some(s=>s.binding===key && s.environment===key && s.optional))
    assert.ok(spec.optionalSecretNames.includes(key))
    assert.ok(!Object.hasOwn(spec.publicVariables,key))
  }
  for (const bindings of [{...fixed,...renewable}, {...renewable,TRIVET_GOOGLE_CLIENT_SECRET:'  '},
    ...Object.keys(renewable).filter(k=>!['TRIVET_GOOGLE_LOGIN_CUSTOMER_ID','TRIVET_GOOGLE_DEVELOPER_TOKEN'].includes(k)).map(k=>{
      const subset = {...renewable}
      delete subset[k]
      return subset
    })]) {
    settings.bindings=bindings
    await restart()
    assert.equal((await read()).status,'no_source')
  }
  assert.deepEqual([issued.length,queries.length],[0,0])
  for (const mode of [renewable,fixed]) {
    settings.bindings={...mode}
    delete settings.bindings.TRIVET_GOOGLE_DEVELOPER_TOKEN
    await restart()
    assert.equal((await read()).status,'complete')
  }
  assert.deepEqual(queries.map(q=>q.index),[1,1,1,0,0,0])
  settings.bindings=fixed
  await restart()
  assert.equal((await read()).status,'complete')
  edge.search=()=>new Response(null,{status:401})
  assert.deepEqual((await read()).reasons,['access_denied'])
  assert.deepEqual(queries.slice(6).map(q=>q.index),[0,0,0,0])
  assert.equal(issued.length,1)
  settings.bindings={...renewable}
  delete settings.bindings.TRIVET_GOOGLE_LOGIN_CUSTOMER_ID
  await restart()
  edge.search=null
  assert.equal((await read()).status,'complete')
  assert.equal(issued.length,2)
})
