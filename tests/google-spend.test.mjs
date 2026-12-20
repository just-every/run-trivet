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
test('Google Ads spend through the built Worker', async t => {
  const keys = await ownerKeys(process.cwd(),{},person)
  const claim = setup.steps.find(s=>s.type==='owner-claim')
  const bindings = ownerBindings(keys,{claim,native:{},email:person.email})
  const origin = bindings.RER_OWNER_CLAIM_APP_ORIGIN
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
  const files = [config.main,...readdirSync('dist/server/assets').filter(s=>s.endsWith('.js')).map(s=>'assets/'+s)]
  const google = Object.fromEntries(deploy.secrets.filter(s=>s.binding.startsWith('TRIVET_GOOGLE_'))
    .map(s=>[s.binding,s.verifyStandIn]))
  const worker = new Miniflare(convertV4MiniflareOptions({
    upstream:origin, modulesRoot:resolve('dist/server'),
    modules:files.map(path=>({type:'ESModule',path:resolve('dist/server',path)})),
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
