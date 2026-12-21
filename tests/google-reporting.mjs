import assert from 'node:assert/strict'
import { campaignWorker, Response } from './campaign-worker.mjs'

export const account = '1234567890'
export const february = {account, month:'2024-02'}
export const march = {account, month:'2024-03'}
export const name = 'trivet.campaign.read'
export const scope = 'https://www.googleapis.com/auth/adwords'

// Only the two Google endpoints are simulated. Keep the real clock, signed
// Business delegation, policy, approval routes, audit and persistent D1.
export async function reporting(t) {
  const id = () => crypto.randomUUID()
  const client = id(), secret = id()+'+&=', refresh = id()+'/+&='
  const developer = id(), login = '1112223333', legacy = id()
  const common = {TRIVET_GOOGLE_CUSTOMER_ID:account, TRIVET_GOOGLE_LOGIN_CUSTOMER_ID:login,
    TRIVET_GOOGLE_DEVELOPER_TOKEN:developer}
  const renewable = {...common, TRIVET_GOOGLE_CLIENT_ID:client, TRIVET_GOOGLE_CLIENT_SECRET:secret,
    TRIVET_GOOGLE_REFRESH_TOKEN:refresh}
  const fixed = {...common, TRIVET_GOOGLE_ACCESS_TOKEN:legacy}
  const customer = {id:account, currencyCode:'USD', timeZone:'UTC'}
  const issued = [], queries = [], logs = [], violations = []
  const edge = {exchange:null, search:null}
  const settings = {bindings:renewable,handleStructuredLogs:entry=>logs.push(entry)}
  const privateValues = [client,secret,refresh,developer,login,legacy]
  function clean(value) {
    const text = JSON.stringify(value)
    assert.ok(![...privateValues,...issued].some(s=>text.includes(s) || text.includes(encodeURIComponent(s))),
      'private provider value escaped')
  }
  function requireWire(ok,field) {
    // An exception inside the outbound handler alone could look like a successful refusal test.
    if (!ok) violations.push(field)
  }
  async function outbound(req) {
    requireWire(req.method==='POST','method')
    const body = await req.text()
    if (req.url==='https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(body)
      requireWire(req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded') &&
        form.size===4 && form.get('client_id')===client && form.get('client_secret')===secret &&
        form.get('refresh_token')===refresh && form.get('grant_type')==='refresh_token','refresh form')
      requireWire(!['developer-token','login-customer-id','authorization'].some(k=>req.headers.has(k)),'OAuth headers')
      const access_token = id()
      issued.push(access_token)
      const reply = {access_token,token_type:'Bearer',expires_in:3600,scope}
      return await edge.exchange?.(reply) ?? Response.json(reply)
    }
    if (req.url!==`https://googleads.googleapis.com/v26/customers/${account}/googleAds:search`) {
      violations.push('unexpected endpoint')
      return new Response(null,{status:400})
    }
    const auth = req.headers.get('authorization')
    const index = [legacy,...issued].findIndex(value=>auth==='Bearer '+value)
    const wire = JSON.stringify([body,...req.headers])
    requireWire(index>=0 && req.headers.get('developer-token')===(settings.bindings.TRIVET_GOOGLE_DEVELOPER_TOKEN ?? null) &&
      req.headers.get('login-customer-id')===(settings.bindings.TRIVET_GOOGLE_LOGIN_CUSTOMER_ID ?? null) &&
      ![client,secret,refresh].some(value=>wire.includes(value)),'Ads headers')
    const {query,pageToken} = JSON.parse(body)
    queries.push({index,query,pageToken})
    const from = query.match(/BETWEEN '(\d{4}-\d\d-01)'/)?.[1]
    const metrics = {costMicros:query.includes('2024-02')?'7200000':'5300000'}
    const campaign = query.includes('FROM campaign') ? {id:'71',name:'Garden',status:'PAUSED',
      resourceName:`customers/${account}/campaigns/71`} : undefined
    const row = {customer,metrics,campaign,...(from?{segments:{date:from}}:{})}
    const page = {totalResultsCount:'1',results:[row]}
    return await edge.search?.(page,queries.at(-1)) ?? Response.json(page)
  }
  const worker = await campaignWorker(t,outbound,undefined,false,settings)
  t.after(()=>{
    assert.deepEqual(violations,[])
    clean(logs)
  })
  const {credential,owner,call} = worker
  const reader = await credential('campaigns:read')
  const checked = async (method,params) => {
    const response = await reader(method,params)
    clean([...response.headers])
    clean(await response.clone().text())
    return response
  }
  const read = (args=february) => call(checked,'campaign.read',args)
  const inspect = async path => {
    const page = await (await owner('/agents/api/'+path)).json()
    clean(page)
    return page
  }
  async function audit() {
    const {rows,differs_from_policy} = await inspect('audit')
    assert.equal(differs_from_policy,0)
    const db = await worker.database()
    for (const table of ['audit','reviews','approvals','events'])
      clean((await db.prepare('SELECT * FROM agent_door_'+table).all()).results)
    assert.equal(await db.prepare('SELECT COUNT(*) FROM trivet_campaigns').first('COUNT(*)'),0)
    return rows.filter(row=>row.tool===name)
  }
  return {...worker,read,checked,inspect,audit,clean,edge,issued,queries,settings,renewable,fixed}
}
