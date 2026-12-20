import { readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { ownerKeys, ownerBindings, ownerClaim } from '../node_modules/@runeditrun/rer/cli/hosted-owner.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import deploy from '../deploy.json' with {type:'json'}
import setup from '../rer-setup.json' with {type:'json'}
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { paired, person } from './paired.mjs'
import config from '../dist/server/wrangler.json' with {type:'json'}
const require = createRequire(resolve('package.json'))
const { Request, Response, Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler'))('miniflare')
async function googleWorker(t, edge, instant) {
  const keys = await ownerKeys(process.cwd(),{},person)
  const claim = setup.steps.find(s=>s.type==='owner-claim')
  const bindings = ownerBindings(keys,{claim,native:{},email:person.email})
  const origin = bindings.RER_OWNER_CLAIM_APP_ORIGIN
  const files = [config.main,...readdirSync('dist/server/assets').filter(s=>s.endsWith('.js')).map(s=>'assets/'+s)]
  const google = Object.fromEntries(deploy.secrets.filter(s=>s.binding.startsWith('TRIVET_GOOGLE_'))
    .map(s=>[s.binding,s.verifyStandIn]))
  const modules = files.map(path=>({type:'ESModule',path:resolve('dist/server',path)}))
  // Fix the isolate's calendar for boundary tests. Keep Date.now() on the same
  // real clock as the signer and D1 for policy and access expiry.
  if (instant) modules.unshift({type:'ESModule',path:resolve('dist/server/calendar.js'),contents:`
    globalThis.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [${Date.parse(instant)}])) }
    }
    export {default} from './${config.main}'
  `})
  const worker = new Miniflare(convertV4MiniflareOptions({
    upstream:origin, modulesRoot:resolve('dist/server'),
    modules,
    compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
    d1Databases:['DB'], bindings:{...bindings,AUTH_ORIGIN:origin,SESSION_SECRET:crypto.randomUUID(),
      INSTALLATION_KEY:randomBytes(32).toString('hex'),TRIVET_AD_NETWORK:'google',...google},
    outboundService:edge,
  }))
  t.after(()=>worker.dispose())
  const db = await worker.getD1Database('DB')
  for (const {sql} of spec.migrations) await db.batch(splitSqlStatements(sql).map(s=>db.prepare(s)))
  const {claimToken} = await ownerClaim({claim,hosted:{origin},keys,email:person.email})
  const send = async req => worker.dispatchFetch(req.url,{
    method:req.method,headers:{...Object.fromEntries(req.headers),host:new URL(origin).host},
    body:await req.text(),redirect:'manual',duplex:'half',
  })
  const claimed = await send(new Request(origin+claim.path,{method:'POST',
    headers:{origin,'cf-connecting-ip':'192.0.2.4',host:new URL(origin).host,'content-type':'application/json'},
    body:JSON.stringify({token:claimToken,displayName:'Lee',returnTo:'/app'})}))
  assert.equal(claimed.status,303)
  const {call,policy,bind,rpc} = paired(send,origin,keys)
  await bind()
  await policy()
  return {call,policy,rpc}
}

test('Google Ads spend through the built Worker', async t => {
  const account = '1234567890', args = {account, month:'2024-02'}
  // Choose a zone whose calendar day differs from UTC at the time of the run.
  const timeZone = new Date().getUTCHours() < 10 ? 'Pacific/Honolulu' : 'Pacific/Kiritimati'
  const customer = {id:account, currencyCode:'JPY', timeZone}
  const requests = []
  let mode = 'success'
  const row = (id,status,costMicros) => ({
    customer, campaign:{id,status,resourceName:`customers/${account}/campaigns/${id}`}, metrics:{costMicros},
  })
  async function edge(req) {
    const body = await req.json()
    requests.push({url:req.url, method:req.method, body,
      authorised:req.headers.get('authorization') === 'Bearer synthetic-access' &&
        req.headers.get('developer-token') === 'synthetic-developer' &&
        req.headers.get('login-customer-id') === '1112223333'})
    const {query,pageToken} = body
    if (mode === 'redirect') return Response.redirect('https://other.invalid/')
    if (mode === 'denied') return Response.json({error:'synthetic-access'}, {status:403})
    if (mode === 'comparison') {
      const client = {id:account, currencyCode:'USD', timeZone:'UTC'}
      if (query.includes('FROM customer')) return Response.json({totalResultsCount:'1',
        results:[query.includes('metrics.') ? {customer:client,metrics:{costMicros:'12000008'}} : {customer:client}]})
      const campaign = pageToken ? row('10071','REMOVED','5') : row('71','PAUSED','12000003')
      campaign.customer = client
      if (pageToken) {
        campaign.metrics.clicks = '9007199254740993'
        campaign.metrics.conversions = 'NaN'
      } else {
        campaign.campaign.name = 'Pilot, "West"'
        Object.assign(campaign.metrics,{clicks:'0', impressions:'45', conversions:1.5})
      }
      return Response.json({totalResultsCount:'2',nextPageToken:pageToken ? undefined : 'opaque-page',results:[campaign]})
    }
    if (query.includes('FROM customer')) {
      if (mode === 'no_control' && query.includes('metrics.')) return Response.json({totalResultsCount:'0',results:[]})
      const metrics = {costMicros:mode === 'difference' ? '9007199254740999' : '9007199254740998'}
      return Response.json({totalResultsCount:'1',results:[query.includes('metrics.') ? {customer,metrics} : {customer}]})
    }
    const full = mode === 'success' || mode === 'failure'
    const totalResultsCount = full ? '10001' : '2'
    if (!pageToken) {
      if (mode === 'revoked') await policy(false,undefined,{agents:['planner'],consents:[]})
      const results = [row('71','PAUSED','9007199254740993')]
      if (full) for (let id=72; id<=10070; id++) results.push(row(String(id),'ENABLED','0'))
      return Response.json({totalResultsCount, nextPageToken:mode === 'truncated' ? undefined : 'opaque-page',results})
    }
    if (mode === 'failure') return Response.json({error:'synthetic-developer'}, {status:503})
    const last = row('10071','REMOVED','5')
    if (mode === 'foreign') last.customer = {...customer,id:'1112223333'}
    if (mode === 'duplicate') last.campaign = row('71','PAUSED','5').campaign
    if (mode === 'missing') delete last.metrics.costMicros
    return Response.json({totalResultsCount:mode === 'changed' ? '3' : totalResultsCount,results:[last]})
  }
  const {call,policy,rpc} = await googleWorker(t,edge)
  const read = args => call('campaigns:read','campaign.read',args)
  assert.equal((await call('decisions:read','campaign.read',args)).code,'insufficient_scope')
  assert.equal((await read({...args,account:'1112223333'})).code,'forbidden')
  assert.equal((await read({...args,from:'2024-02-01'})).code,'invalid_arguments')
  assert.equal(requests.length,0)

  const result = await read(args)
  assert.equal(result.status,'complete')
  assert.equal(result.campaigns.length,10001)
  assert.equal(result.comparison,undefined)
  assert.ok(result.comparisonReasons.includes('unsafe_micros'))
  assert.ok(result.comparisonReasons.includes('review_campaign_limit'))
  assert.deepEqual([result.campaigns[0],result.campaigns.at(-1)],[
    {id:'71',status:'PAUSED',costMicros:'9007199254740993'},
    {id:'10071',status:'REMOVED',costMicros:'5'},
  ])
  assert.deepEqual([result.currency,result.timeZone,result.controlMicros,result.spendMicros,result.varianceMicros],
    ['JPY',customer.timeZone,'9007199254740998','9007199254740998','0'])
  assert.equal(requests.length,4)
  for (const {url,method,body,authorised} of requests) {
    assert.equal(url,'https://googleads.googleapis.com/v26/customers/1234567890/googleAds:search')
    assert.equal(method,'POST')
    assert.ok(authorised)
    assert.equal(body.pageSize,undefined)
    assert.equal(body.searchSettings.returnTotalResultsCount,true)
  }
  const [,control,first,second] = requests.map(r=>r.body)
  assert.match(control.query,/metrics.cost_micros FROM customer WHERE segments.month = '2024-02-01'$/)
  assert.match(first.query,/FROM campaign WHERE segments.month = '2024-02-01' AND campaign.status IN \('ENABLED', 'PAUSED', 'REMOVED'\)/)
  assert.deepEqual(second,{...first,pageToken:'opaque-page'})
  assert.doesNotMatch(JSON.stringify(result),/opaque-page|synthetic-|capMicros|utm_/)

  requests.length = 0
  const current = new Intl.DateTimeFormat('sv-SE',{timeZone:customer.timeZone,dateStyle:'short'}).format(new Date())
  assert.equal(result.extracted,current)
  assert.deepEqual((await read({account,month:current.slice(0,7)})).reasons,['month_not_closed'])
  assert.equal(requests.length,1)
  mode = 'difference'
  requests.length = 0
  const gap = await read(args)
  assert.equal(requests.length,4)
  assert.deepEqual([gap.status,gap.varianceMicros],['partial','1'])
  assert.equal(gap.comparison,undefined)
  assert.ok(gap.comparisonReasons.includes('control_difference'))

  mode = 'comparison'
  requests.length = 0
  const source = await read(args)
  assert.equal(requests.length,4)
  for (const field of ['campaign.name','metrics.clicks','metrics.impressions','metrics.conversions'])
    assert.ok(requests[2].body.query.includes(field))
  assert.deepEqual(source.comparisonReasons,[])
  assert.deepEqual(source.unavailable,{name:1,clicks:1,impressions:1,conversions:1})
  assert.doesNotMatch(JSON.stringify(source),/opaque-page|synthetic-/)
  const input = {...source.comparison, asOf:source.extracted, windowDays:90, qualification:'Sales accepted v1',
    evidenceCsv:`Contact ID,Deal ID,Receipt ID,Click ID,Campaign ID,Account ID,Interaction date,Qualified date,Won date,Payment date,Booked,Amount,Currency
A,D,P,G,71,1234567890,2024-02-01,2024-02-02,2024-02-03,2024-02-04,30,30,USD
B,E,Q,,,1234567890,2024-02-02,2024-02-03,2024-02-04,2024-02-05,7,7,USD`}
  const preview = data => call('decisions:read','decision.compare',data)
  assert.equal((await call('campaigns:read','decision.compare',input)).code,'insufficient_scope')
  const {report} = await preview(input)
  assert.deepEqual([report.period.controlMicros,report.history.spend,report.history.variance],[12000008,12000008,0])
  const [pilot,removed] = report.campaigns
  assert.deepEqual([pilot.name,pilot.cost,pilot.clicks,pilot.impressions,pilot.conversions,pilot.qualified,pilot.net],
    ['Pilot, "West"',12000003,0,45,1.5,1,30000000])
  assert.deepEqual([removed.campaign,removed.cost,removed.clicks,removed.impressions,removed.conversions],
    ['10071',5,null,null,null])
  assert.equal(removed.name,'')
  assert.ok(report.history.findings.some(f => f.includes('missing a campaign name for 10071')))
  assert.equal(report.evidence.unresolved[0].totals.net,7000000)
  assert.equal((await call('decisions:read','workspace.snapshot',{})).comparisons,0)

  const review = {calls:[{campaign:'71',choice:'Retain'},{campaign:'10071',choice:'Collect better data'}],
    reasons:'One qualified lead cost 12.000003 USD. Matched cash was 30 USD with 7 unresolved.',revisit:input.asOf}
  const record = data => call('decisions:write','decision.record',{...data,idempotency_key:crypto.randomUUID()})
  const original = await record({...input,review})
  const revised = {...input,evidenceCsv:input.evidenceCsv+'\nA,D,R,G,71,1234567890,2024-02-01,2024-02-02,2024-02-03,2024-03-04,30,-20,USD'}
  assert.equal((await preview(revised)).report.campaigns[0].net,10000000)
  const updated = await record({...revised,review:{...review,calls:[{campaign:'71',choice:'Pause'},review.calls[1]],
    reasons:'The refund left 10 USD against 12.000003 USD per qualified lead. 7 USD remains unresolved.'}})
  assert.notEqual(original.id,updated.id)
  assert.equal((await call('decisions:read','decision.list',{})).decisions.length,2)
  for (const [saved,net,choice] of [[original,30000000,'Retain'],[updated,10000000,'Pause']]) {
    const resource = await rpc('decisions:read','resources/read',{uri:'trivet://decision/'+saved.id})
    const {report} = JSON.parse(resource.contents[0].text)
    assert.equal(report.review.calls[0].choice,choice)
    assert.equal(report.campaigns[0].net,net)
    assert.equal(report.campaigns[0].conversions,1.5)
    assert.equal(report.history.spend,12000008)
  }
  await policy(true)
  assert.equal((await read(args)).code,'agents_paused')
  await policy()
  assert.equal(requests.length,4)
  for (const [scenario,reason,count] of [
    ['no_control','missing_rows',2], ['redirect','provider_error',1], ['truncated','missing_rows',3],
    ['failure','provider_error',4], ['foreign','customer_mismatch',4], ['missing','invalid_integer',4],
    ['changed','count_changed',4], ['duplicate','invalid_campaign',4], ['denied','access_denied',1], ['revoked','authority_changed',3],
  ]) {
    requests.length = 0
    mode = scenario
    const failure = await read(args)
    assert.equal(requests.length,count,scenario)
    assert.deepEqual(failure.reasons,[reason])
    assert.equal(failure.status,'read_failed')
    assert.doesNotMatch(JSON.stringify(failure),/opaque-page|synthetic-|Micros|"campaigns":/)
  }
  requests.length = 0
  assert.equal((await read(args)).code,'unauthenticated')
  assert.equal(requests.length,0)
})

async function dailyWorker(t) {
  const account = '1234567890'
  const customer = {id:account, currencyCode:'USD', timeZone:'America/Los_Angeles'}
  const args = {account,month:'2024-02',daily:true}
  const first = '2024-02-01', last = '2024-02-29'
  const campaign = (id,costMicros,conversions,date) => ({
    customer, campaign:{id,name:'West, '+id,status:id==='71'?'PAUSED':'REMOVED',resourceName:`customers/${account}/campaigns/${id}`},
    metrics:{costMicros,conversions,clicks:'0'}, ...(date ? {segments:{date}} : {}),
  })
  const monthly = [campaign('71','12000003',1.5),campaign('72','5')]
  const rows = [campaign('71','4000001',0.25,first),campaign('71','8000002',1.25,last),campaign('72','5',undefined,last)]
  const controls = ['4000001','8000007'].map((costMicros,i)=>({customer,segments:{date:i?last:first},metrics:{costMicros}}))
  const requests = []
  const fixture = {controls,rows,monthly,requests,args}
  const {call,policy,rpc} = await googleWorker(t,async req => {
    assert.equal(req.url,'https://googleads.googleapis.com/v26/customers/1234567890/googleAds:search')
    const {query,pageToken} = await req.json()
    requests.push({query,pageToken})
    const client = query.includes('FROM customer')
    if (!query.includes('segments.date')) {
      const results = client ? [query.includes('metrics.') ? {customer,metrics:{costMicros:'12000008'}} : {customer}] : monthly
      return Response.json({results,totalResultsCount:String(results.length)})
    }
    assert.match(query,/segments.date BETWEEN '2024-02-01' AND '2024-02-29'/)
    assert.match(query,/SELECT .*segments.date.* FROM/)
    if (!client) assert.match(query,/campaign.status IN \('ENABLED', 'PAUSED', 'REMOVED'\)/)
    const all = client ? controls : rows
    if (!client && fixture.pause === Boolean(pageToken)) await policy(true)
    const more = !pageToken && all.length > 1
    return Response.json({results:more ? all.slice(0,1) : pageToken ? all.slice(1) : all,
      totalResultsCount:String(all.length), nextPageToken:more ? 'private-page' : undefined})
  })
  return Object.assign(fixture,{call,rpc,policy,read:()=>call('campaigns:read','campaign.read',args)})
}

test('Sparse local spend survives comparison and two Worker decision snapshots', async t => {
  const {read,requests,call,rpc} = await dailyWorker(t)
  const source = await read()
  assert.equal(source.status,'complete')
  assert.equal(requests.length,7)
  for (const index of [3,5]) assert.deepEqual(requests[index+1],{...requests[index],pageToken:'private-page'})
  assert.doesNotMatch(JSON.stringify(source),/private-page|synthetic-/)
  assert.deepEqual(source.daily.days.map(d=>[d.day,d.controlMicros,d.spendMicros,d.varianceMicros]),
    [['2024-02-01','4000001','4000001','0'],['2024-02-29','8000007','8000007','0']])
  assert.equal(source.daily.missingDays.length,27)
  assert.equal(source.daily.unavailable.conversions,1)
  assert.equal(source.comparison.historyCsv.split('\r\n').length,4)
  const input = {...source.comparison,asOf:source.extracted,windowDays:90,qualification:'Sales accepted v1',
    evidenceCsv:`Contact ID,Deal ID,Receipt ID,Click ID,Campaign ID,Account ID,Interaction date,Qualified date,Won date,Payment date,Booked,Amount,Currency
A,D,P,G,71,1234567890,2024-02-01,2024-02-02,2024-02-03,2024-02-04,30,30,USD`}
  function check(report,net) {
    assert.equal(report.period.timeZone,'America/Los_Angeles')
    assert.deepEqual([report.history.spend,report.history.variance],[12000008,0])
    assert.deepEqual(report.history.days,[{day:'2024-02-01',cost:4000001},{day:'2024-02-29',cost:8000007}])
    const [west,removed] = report.campaigns
    assert.deepEqual([west.grain,west.cost,west.conversions,west.net,west.qualified],['daily',12000003,1.5,net,1])
    assert.deepEqual(west.days.map(d=>[d.day,d.cost,d.conversions]),[['2024-02-01',4000001,0.25],['2024-02-29',8000002,1.25]])
    assert.deepEqual(west.missingDays,source.daily.missingDays)
    assert.deepEqual([removed.days.length,removed.missingDays.length,removed.cost,removed.conversions],[1,28,5,null])
  }
  const ids = []
  for (const net of [30000000,10000000]) {
    check((await call('decisions:read','decision.compare',input)).report,net)
    const saved = await call('decisions:write','decision.record',{...input,idempotency_key:crypto.randomUUID()})
    check(saved.report,net)
    ids.push(saved.id)
    if (ids.length===1) input.evidenceCsv+='\nA,D,R,G,71,1234567890,2024-02-01,2024-02-02,2024-02-03,2024-03-04,30,-20,USD'
  }
  assert.notEqual(ids[0],ids[1])
  for (const [i,id] of ids.entries()) {
    const resource = await rpc('decisions:read','resources/read',{uri:'trivet://decision/'+id})
    check(JSON.parse(resource.contents[0].text).report,i ? 10000000 : 30000000)
  }
  assert.equal(requests.length,7)
})

test('Daily controls and campaign totals independently gate comparison', async t => {
  const f = await dailyWorker(t)
  const {args,call,requests,controls,rows,read} = f
  for (const bad of [{daily:true},{...args,id:'71'},{...args,daily:'yes'}])
    assert.equal((await call('campaigns:read','campaign.read',bad)).code,'invalid_arguments')
  assert.equal(requests.length,0)
  async function blocked(reason,status='partial') {
    const result = await read()
    assert.equal(result.status,status)
    assert.ok(result.reasons.includes(reason),JSON.stringify(result.reasons))
    assert.equal(result.comparison,undefined)
    if (status==='read_failed') assert.equal(result.daily,undefined)
    return result
  }
  controls[0].metrics.costMicros='4000002'
  controls[1].metrics.costMicros='8000006'
  assert.deepEqual((await blocked('daily_control_difference')).daily.days.map(d=>d.varianceMicros),['1','-1'])
  controls[0].metrics.costMicros='4000001'
  controls[1].metrics.costMicros='8000007'
  rows[1].metrics.costMicros='8000001'
  rows[2].metrics.costMicros='6'
  assert.deepEqual((await blocked('campaign_difference')).daily.checks.map(c=>c.varianceMicros),['1','-1'])
  rows[1].metrics.costMicros='8000002'
  rows[2].metrics.costMicros='5'
  rows[1].metrics.conversions=1
  await blocked('campaign_metric_difference')
  rows[1].metrics.conversions=1.25
  controls[0].segments.date='2024-02-02'
  await blocked('missing_daily_control')
  controls[0].segments.date='2024-02-29'
  await blocked('duplicate_daily_control','read_failed')
  controls[0].segments.date='2024-02-01'
  rows[1].segments.date='2024-02-30'
  await blocked('invalid_day','read_failed')
  rows[1].segments.date='2024-02-01'
  await blocked('duplicate_daily_campaign','read_failed')
  rows[1].segments.date='2024-02-29'
  for (const pause of [false,true]) {
    requests.length=0
    f.pause=pause
    await blocked('authority_changed','read_failed')
    assert.equal(requests.length,pause ? 7 : 6)
    await f.policy()
  }
})

test('Daily reads keep explicit zeros and exact large micros without offering an unsafe import', async t => {
  const {rows,controls,monthly,read} = await dailyWorker(t)
  rows[0].metrics.costMicros=controls[0].metrics.costMicros='0'
  rows[1].metrics.costMicros='12000003'
  controls[1].metrics.costMicros='12000008'
  rows[0].metrics.conversions=1e-7
  rows[1].metrics.conversions=1.4999999
  const zero = await read()
  assert.equal(zero.daily.days[0].spendMicros,'0')
  assert.match(zero.comparison.historyCsv,/0\.000000,0,"",0\.0000001,/)
  rows[0].campaign.name='x'.repeat(350000)
  const large = await read()
  assert.deepEqual(large.comparisonReasons,['history_csv_limit'])
  assert.equal(large.comparison,undefined)
  rows[0].campaign.name='West'
  rows[1].metrics.costMicros=monthly[0].metrics.costMicros='9007199254740993'
  controls[1].metrics.costMicros='9007199254740998'
  const unsafe = await read()
  assert.equal(unsafe.daily.days[1].spendMicros,'9007199254740998')
  assert.equal(unsafe.daily.checks[0].varianceMicros,'0')
  assert.equal(unsafe.daily.varianceMicros,'-9007199242740990')
  assert.ok(unsafe.comparisonReasons.includes('unsafe_micros'))
  assert.equal(unsafe.comparison,undefined)
})

test('Provisional spend uses only elapsed account days and rereads the Google edge', async t => {
  const account = '1234567890', args = {account,currentMonth:true}
  const instant = '2026-03-01T01:00:00.000Z'
  const customer = {id:account,currencyCode:'USD',timeZone:'America/Los_Angeles'}
  const first = '2026-02-01', last = '2026-02-27'
  const observation = (date,costMicros,id) => ({
    customer,segments:{date},metrics:{costMicros},
    ...(id ? {campaign:{id,name:'West '+id,status:id==='71'?'ENABLED':'REMOVED',
      resourceName:`customers/${account}/campaigns/${id}`}} : {}),
  })
  const controls = [observation(first,'0'),observation(last,'9007199254740998')]
  const rows = [observation(first,'0','71'),observation(last,'9007199254740993','71'),observation(last,'5','72')]
  const requests = []
  let mode = 'ok'
  const {call,policy,rpc} = await googleWorker(t,async req => {
    assert.equal(req.url,'https://googleads.googleapis.com/v26/customers/1234567890/googleAds:search')
    assert.equal(req.method,'POST')
    const {query,pageToken} = await req.json()
    requests.push({query,pageToken})
    if (!query.includes('metrics.')) return Response.json({results:[{customer}],totalResultsCount:'1'})
    assert.match(query,/segments.date BETWEEN '2026-02-01' AND '2026-02-27'/)
    assert.doesNotMatch(query,/segments.month/)
    const client = query.includes('FROM customer')
    if (!client) {
      assert.match(query,/campaign.status IN \('ENABLED', 'PAUSED', 'REMOVED'\)/)
      if (mode==='pause' && pageToken) await policy(true)
      if (mode==='revoke' && !pageToken) await policy(false,undefined,{agents:['planner'],consents:[]})
      if (mode==='failure' && pageToken) return Response.json({error:'private-page'},{status:503})
      if (mode==='denied' && pageToken) return Response.json({error:'synthetic-access'},{status:403})
    }
    if (mode==='empty') return Response.json({totalResultsCount:'0',results:[]})
    if (mode==='control_failure' && client && pageToken) return Response.json({}, {status:503})
    const all = client ? controls : rows
    const more = !pageToken && all.length > 1
    return Response.json({results:more ? all.slice(0,1) : pageToken ? all.slice(1) : all,
      totalResultsCount:mode==='limit' ? '20001' : String(all.length), nextPageToken:more ? 'private-page' : undefined})
  },instant)
  const read = (input=args) => call('campaigns:read','campaign.read',input)
  const list = await rpc('campaigns:read','tools/list')
  assert.equal(list.tools.find(t=>t.name==='trivet.campaign.read').inputSchema.properties.currentMonth.type,'boolean')
  for (const bad of [{currentMonth:true},{account},{...args,currentMonth:false},{...args,currentMonth:'true'},
    {...args,month:'2026-02'},{...args,daily:true},{...args,id:'a'.repeat(64)},{...args,from:first,to:last}])
    assert.equal((await read(bad)).code,'invalid_arguments')
  assert.equal((await read({...args,account:'1112223333'})).code,'forbidden')
  assert.equal((await call('decisions:read','campaign.read',args)).code,'insufficient_scope')
  assert.equal(requests.length,0)
  const result = await read()
  assert.equal(result.code,undefined)
  assert.deepEqual([result.month,result.extracted,result.through,result.asOf,result.provisional,result.status],
    ['2026-02','2026-02-28',last,instant,true,'partial'])
  assert.equal(requests.length,5)
  for (const i of [1,3]) assert.deepEqual(requests[i+1],{...requests[i],pageToken:'private-page'})
  assert.deepEqual(result.reasons,['missing_days'])
  assert.deepEqual(result.coverage,{elapsedDays:27,controlDays:2,campaignDays:2,
    missingDays:Array.from({length:25},(_,i)=>'2026-02-'+String(i+2).padStart(2,'0'))})
  assert.deepEqual(result.days.map(d=>[d.day,d.controlMicros,d.spendMicros,d.varianceMicros]),
    [[first,'0','0','0'],[last,'9007199254740998','9007199254740998','0']])
  assert.deepEqual(result.campaigns.map(c=>[c.id,c.status,c.costMicros,c.days.map(d=>d.costMicros)]),
    [['71','ENABLED','9007199254740993',['0','9007199254740993']],['72','REMOVED','5',['5']]])
  assert.deepEqual([result.controlMicros,result.spendMicros,result.varianceMicros],['9007199254740998','9007199254740998','0'])
  assert.doesNotMatch(JSON.stringify(result),/comparison|historyCsv|forecast|budget|private-page|synthetic-/)
  assert.deepEqual((await read({account,month:'2026-02'})).reasons,['month_not_closed'])
  assert.equal((await read()).spendRevision,result.spendRevision)
  rows[1].metrics.costMicros='9007199254740991'
  controls[1].metrics.costMicros='9007199254740996'
  const revised = await read()
  assert.notEqual(revised.spendRevision,result.spendRevision)
  assert.equal(revised.spendMicros,'9007199254740996')
  assert.equal(revised.campaigns[0].costMicros,'9007199254740991')
  controls[0].metrics.costMicros='1'
  controls[1].metrics.costMicros='9007199254740995'
  const difference = await read()
  assert.equal(difference.varianceMicros,'0')
  assert.deepEqual(difference.days.map(d=>d.varianceMicros),['1','-1'])
  assert.ok(difference.reasons.includes('daily_control_difference'))
  controls[0].segments.date='2026-02-02'
  const gaps = await read()
  assert.deepEqual(gaps.days.slice(0,2).map(d=>[d.controlMicros,d.spendMicros,d.varianceMicros]),
    [[null,'0',null],['1',null,null]])
  assert.equal(gaps.varianceMicros,null)
  assert.ok(gaps.reasons.includes('missing_daily_control') && gaps.reasons.includes('missing_daily_campaigns'))
  controls[0].segments.date=first
  assert.equal((await call('decisions:read','workspace.snapshot',{})).comparisons,0)

  customer.timeZone='Pacific/Kiritimati'
  requests.length=0
  const start = await read()
  assert.equal(requests.length,1)
  assert.deepEqual([start.month,start.extracted,start.through,start.status,start.controlMicros,start.spendMicros],
    ['2026-03','2026-03-01',null,'no_complete_days',null,null])
  assert.deepEqual(start.campaigns,[])
  customer.timeZone='America/Los_Angeles'
  mode='empty'
  const empty = await read()
  assert.deepEqual([empty.status,empty.coverage.missingDays.length,empty.controlMicros,empty.spendMicros,empty.varianceMicros],
    ['partial',27,null,null,null])
  mode='ok'
  controls.length=rows.length=0
  for (const date of [first,...result.coverage.missingDays,last]) {
    controls.push(observation(date,'0'))
    rows.push(observation(date,'0','71'))
  }
  const zero = await read()
  assert.deepEqual([zero.status,zero.provisional,zero.controlMicros,zero.spendMicros,zero.varianceMicros],
    ['complete',true,'0','0','0'])
  assert.equal(zero.comparison,undefined)
  assert.equal(zero.campaigns[0].days.length,27)
  rows[1].segments.date='2026-02-28'
  for (const [scenario,reason,count] of [['today','invalid_day',5],['limit','row_limit',2],
    ['control_failure','provider_error',3],['failure','provider_error',5],['denied','access_denied',5],['pause','authority_changed',5],['revoke','authority_changed',4]]) {
    mode=scenario
    requests.length=0
    const failure = await read()
    assert.equal(requests.length,count,scenario)
    assert.deepEqual([failure.status,failure.reasons],['read_failed',[reason]])
    assert.doesNotMatch(JSON.stringify(failure),/private-page|synthetic-|Micros|"campaigns":|spendRevision/)
    rows[1].segments.date='2026-02-02'
    if (mode==='pause') {
      assert.equal((await read()).code,'agents_paused')
      await policy()
    }
  }
  requests.length=0
  assert.equal((await read()).code,'unauthenticated')
  assert.equal(requests.length,0)
})
