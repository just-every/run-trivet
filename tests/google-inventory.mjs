import assert from 'node:assert/strict'
import { campaignWorker, Response } from './campaign-worker.mjs'

export const scope='google:inventory', tool='campaign.google_inventory', name='trivet.'+tool
export const args={account:'1234567890',from:'2025-05-01',through:'2025-05-02'}
const customer={id:args.account,resourceName:'customers/'+args.account,status:'ENABLED',currencyCode:'USD',timeZone:'America/Chicago'}
const clientFields='customer.resource_name, customer.id, customer.status, customer.currency_code, customer.time_zone'
const fields='campaign.resource_name, campaign.id, campaign.status'
const metrics='metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions'
const range=" FROM campaign WHERE campaign.status IN ('ENABLED', 'PAUSED', 'REMOVED') AND segments.date BETWEEN '2025-05-01' AND '2025-05-02' ORDER BY campaign.id"
const monthly='customer.id, customer.currency_code, customer.time_zone'
const month="WHERE segments.month = '2025-05-01'"
const resourceName=customer.resourceName+'/campaigns/71'
const queries={
  monthMetadata:`SELECT ${monthly} FROM customer`,
  control:`SELECT ${monthly}, metrics.cost_micros FROM customer ${month}`,
  campaigns:`SELECT ${monthly}, ${fields}, campaign.name, metrics.clicks, metrics.impressions, metrics.conversions, metrics.cost_micros FROM campaign ${month} AND campaign.status IN ('ENABLED', 'PAUSED', 'REMOVED') ORDER BY campaign.id`,
  metadata:'SELECT '+clientFields+' FROM customer',
  inventory:`SELECT ${clientFields}, ${fields}, campaign.name, ${metrics}${range}`,
  daily:`SELECT ${clientFields}, ${fields}, segments.date, ${metrics}${range}, segments.date`,
  inspect:'SELECT customer.resource_name, customer.id, customer.status, '+fields+' FROM campaign WHERE campaign.id = 71',
}

export async function inventory(t,baseline,offline=false,legacyHeader=true) {
  const access=crypto.randomUUID(), developer=crypto.randomUUID(), login='1112223333', pause=crypto.randomUUID()
  const grant={TRIVET_GOOGLE_CLIENT_ID:crypto.randomUUID(),TRIVET_GOOGLE_CLIENT_SECRET:crypto.randomUUID(),TRIVET_GOOGLE_REFRESH_TOKEN:crypto.randomUUID()}
  const bindings={TRIVET_GOOGLE_CUSTOMER_ID:args.account,TRIVET_GOOGLE_LOGIN_CUSTOMER_ID:login,
    TRIVET_GOOGLE_PAUSE_CUSTOMER_ID:args.account,TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN:pause,
    ...(legacyHeader ? {TRIVET_GOOGLE_DEVELOPER_TOKEN:developer} : {}),...(offline ? grant : {TRIVET_GOOGLE_ACCESS_TOKEN:access})}
  const edge={calls:[],first:7200001n,hook:null,access,status:'ENABLED'}
  const errors=[], logs=[]
  const clean=value=>assert.ok(![access,developer,pause,login,...Object.values(grant),'next-inventory','next-daily']
    .some(v=>JSON.stringify(value).includes(v)),'private data crossed the door')
  const worker=await campaignWorker(t,async request=>{
    if (request.url==='https://oauth2.googleapis.com/token' && offline) {
      edge.calls.push('exchange')
      await edge.hook?.('exchange')
      return Response.json({access_token:access,token_type:'Bearer',expires_in:3600})
    }
    const body=await request.json()
    if (request.url==='https://googleads.googleapis.com/v26/'+customer.resourceName+'/campaigns:mutate') {
      edge.calls.push('mutate')
      if (request.method!=='POST' || request.headers.get('authorization')!=='Bearer '+pause ||
          request.headers.get('login-customer-id')!==login || request.headers.get('developer-token')!==(legacyHeader?developer:null) ||
          JSON.stringify(body)!==JSON.stringify({operations:[{update:{resourceName,status:'PAUSED'},updateMask:'status'}]}))
        errors.push('unexpected mutation')
      const reply=await edge.hook?.('mutate')
      if (reply) return reply
      edge.status='PAUSED'
      return Response.json({results:[{resourceName}]})
    }
    const kind=Object.keys(queries).find(k=>queries[k]===body.query)
    if (!kind || request.method!=='POST' || request.url!=='https://googleads.googleapis.com/v26/'+customer.resourceName+'/googleAds:search' ||
        request.headers.get('authorization')!=='Bearer '+(kind==='inspect'?pause:access) ||
        request.headers.get('developer-token')!== (legacyHeader ? developer : null) || request.headers.get('login-customer-id')!==login ||
        body.searchSettings?.returnTotalResultsCount!==true || 'pageSize' in body ||
        body.pageToken!==undefined && body.pageToken!=='next-'+kind) {
      errors.push('unexpected request')
      return new Response(null,{status:400})
    }
    const phase=kind+(body.pageToken?'2':'')
    edge.calls.push(phase)
    const row=(id,status,cost,clicks,impressions,conversions,date)=>({
      customer:{...customer},campaign:{id,resourceName:customer.resourceName+'/campaigns/'+id,status,name:'Garden'},
      metrics:{costMicros:String(cost),clicks:String(clicks),impressions:String(impressions),conversions},
      ...(date?{segments:{date}}:{}),
    })
    const page={
      metadata:{totalResultsCount:'1',results:[{customer:{...customer}}]},
      inventory:{totalResultsCount:'4',nextPageToken:'next-inventory',results:[
        row('71','ENABLED',edge.first+2n,13,91,0),row('72','PAUSED',17,2,3,0.75)]},
      inventory2:{totalResultsCount:'4',results:[row('73','ENABLED',0,0,0,0),row('74','REMOVED',0,0,0,0)]},
      daily:{totalResultsCount:'3',nextPageToken:'next-daily',results:[row('71','ENABLED',edge.first,11,82,0,args.from)]},
      daily2:{totalResultsCount:'3',results:[row('71','ENABLED',2,2,9,0,args.through),row('72','ENABLED',17,2,3,0.75,args.from)]},
      monthMetadata:{totalResultsCount:'1',results:[{customer:{...customer}}]},
      control:{totalResultsCount:'1',results:[{customer:{...customer},metrics:{costMicros:'7200020'}}]},
      campaigns:{totalResultsCount:'2',results:[row('71',edge.status,7200003,13,91,0),row('72','PAUSED',17,2,3,0.75)]},
      inspect:{totalResultsCount:'1',results:[row('71',edge.status,0,0,0,0)]},
    }[phase]
    return await edge.hook?.(phase,page) ?? Response.json(page)
  },undefined,false,{bindings,handleStructuredLogs:entry=>logs.push(entry)},baseline)
  t.after(()=>{ assert.deepEqual(errors,[]); clean(logs) })
  const client=await worker.credential(scope)
  const read=async (who=client,input=args)=>{
    const result=await worker.call(who,tool,input)
    clean(result)
    return result
  }
  const inspect=async path=>{
    const result=await (await worker.owner('/agents/api/'+path)).json()
    clean(result)
    return result
  }
  const local=async paused=>assert.equal((await worker.owner('/agents/api/pause',{method:'POST',body:JSON.stringify({paused})})).status,200)
  return {...worker,client,read,inspect,local,edge,clean,bindings}
}
