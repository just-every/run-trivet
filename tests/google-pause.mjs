import assert from 'node:assert/strict'
import { campaignWorker, Response } from './campaign-worker.mjs'

export const selection = {account:'1234567890',campaignId:'71'}
export const customer = 'customers/'+selection.account
export const resourceName = customer+'/campaigns/'+selection.campaignId
export const write = 'campaign.google_pause', read = 'campaign.google_state'

export async function direct(t,baseline) {
  const token = crypto.randomUUID(), developer = crypto.randomUUID(), login = '1112223333'
  const bindings = {TRIVET_GOOGLE_CUSTOMER_ID:selection.account,TRIVET_GOOGLE_LOGIN_CUSTOMER_ID:login,
    TRIVET_GOOGLE_PAUSE_CUSTOMER_ID:selection.account,TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN:token,
    TRIVET_GOOGLE_ACCESS_TOKEN:crypto.randomUUID(),TRIVET_GOOGLE_DEVELOPER_TOKEN:developer}
  const edge = {status:'ENABLED',account:'ENABLED',calls:[],search:null,mutate:null}
  const errors = [], logs = []
  const worker = await campaignWorker(t,async request=>{
    const method = request.url.split('/').at(-1)
    edge.calls.push(method)
    if (request.url!=='https://googleads.googleapis.com/v26/'+customer+'/'+method ||
        request.method!=='POST' || request.headers.get('authorization')!=='Bearer '+token ||
        request.headers.get('login-customer-id')!==login || request.headers.get('developer-token')!==developer)
      errors.push('incorrect request')
    const body = await request.json()
    if (method==='googleAds:search') {
      if (body.query!=='SELECT customer.resource_name, customer.id, customer.status, campaign.resource_name, campaign.id, campaign.status FROM campaign WHERE campaign.id = 71' ||
          body.searchSettings?.returnTotalResultsCount!==true || body.pageToken!==undefined) errors.push('query')
      const page = {totalResultsCount:'1',results:[{
        customer:{id:selection.account,resourceName:customer,status:edge.account},
        campaign:{id:selection.campaignId,resourceName,status:edge.status},
      }]}
      return await edge.search?.(page) ?? Response.json(page)
    }
    if (method!=='campaigns:mutate' || JSON.stringify(body)!==JSON.stringify({
      operations:[{update:{resourceName,status:'PAUSED'},updateMask:'status'}]})) errors.push('mutation')
    if (edge.mutate) return edge.mutate()
    edge.status='PAUSED'
    return Response.json({results:[{resourceName}]})
  },undefined,false,{bindings,handleStructuredLogs:entry=>logs.push(entry)},baseline)
  const clean = value=>{
    const text = JSON.stringify(value)
    assert.ok(![token,developer,login,bindings.TRIVET_GOOGLE_ACCESS_TOKEN].some(v=>text.includes(v)),'private binding reflected')
  }
  t.after(()=>{ assert.deepEqual(errors,[]); clean(logs) })
  const {credential,call,owner} = worker
  const client = await credential('google:pause google:inspect')
  const state = async ()=>{ const result = await call(client,read,selection);clean(result);return result }
  const pause = async (key='pause',who=client)=>{
    const result = await call(who,write,{...selection,idempotency_key:key})
    clean(result)
    return result
  }
  const local = async paused=>assert.equal((await owner('/agents/api/pause',
    {method:'POST',body:JSON.stringify({paused})})).status,200)
  const inspect = async path=>{
    const page = await (await owner('/agents/api/'+path)).json()
    clean(page)
    return page
  }
  const approval = async key=>{
    const held = await pause(key)
    assert.equal(held.code,'approval_required')
    return (await inspect('approvals/'+held.approval.id)).approval
  }
  const approve = async ({id,revision,summary_sha256})=>
    (await (await owner('/agents/api/approvals/'+id+'/approve',
      {method:'POST',body:JSON.stringify({revision,summary_sha256})})).json()).approval
  return {...worker,edge,bindings,client,state,pause,local,inspect,approval,approve}
}
