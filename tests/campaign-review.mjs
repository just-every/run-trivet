import assert from 'node:assert/strict'
import { autonomousPolicy } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import network from './ad-network.mjs'
import { campaignWorker, Response } from './campaign-worker.mjs'

export const campaign = {
  key:'spring',name:' Spring & summer ',currency:'USD',dailyBudgetMicros:1000001,capMicros:25000001,
  startDate:'2027-03-01',endDate:'2027-04-30',
  audience:{locations:['US','US','CA'],languages:[' en ','fr'],keywords:['red, blue','green'],interests:['gardening'],ageMin:23,ageMax:55},
  creative:{headline:' Spring <sale> ',body:'Find a garden centre.',imageUrl:'https://example.invalid/spring.jpg',
    destination:'https://example.invalid/shop?q=a%20b&utm_campaign=old&utm_source=old#today'},
}
export const tagged = 'https://example.invalid/shop?q=a+b&utm_campaign=spring&utm_source=broker.invalid&utm_medium=paid#today'
export const create = (idempotency_key,body=campaign.creative.body) =>
  ({op:'create',idempotency_key,campaign:{...campaign,creative:{...campaign.creative,body}}})
export const hold = (cls,extra={}) => ({id:cls,class:cls,do:'approval',approver:['sponsor'],wait:'PT1H',...extra})
export const held = {...autonomousPolicy(),rules:[...autonomousPolicy().rules,hold('money'),hold('external'),hold('live')]}

// The signer, the store and the Worker share one moved clock. A move takes effect at the Worker's next start.
export function movedClock(t) {
  const RealDate = Date
  let shift = 0
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [RealDate.now()+shift])) }
    static now() { return RealDate.now()+shift }
  }
  t.after(() => { globalThis.Date = RealDate })
  return {instant:() => shift,move:elapsed => { shift = elapsed }}
}

export async function desk(t, broker = network.fetch, instant) {
  const writes = [], reads = []
  const worker = await campaignWorker(t, async req=>{
    const url = new URL(req.url)
    assert.equal(url.origin,'https://broker.invalid')
    if (req.method === 'GET') reads.push(url.pathname+url.search)
    else writes.push({method:req.method,path:url.pathname,...await req.clone().json()})
    const response = await broker(req)
    return new Response(await response.text(),{status:response.status})
  },instant,true)
  const {call,owner,rpc} = worker
  const read = args=>call('campaigns:read','campaign.read',args)
  const apply = (args,client='campaigns:write')=>call(client,'campaign.apply',args)
  const raw = args=>rpc('campaigns:write','tools/call',{name:'trivet.campaign.apply',arguments:args})
  const get = async id=>(await (await owner('/agents/api/approvals/'+id)).json()).approval
  async function request(args,client) {
    const result = await apply(args,client)
    assert.equal(result.code,'approval_required')
    const row = await get(result.approval.id)
    assert.equal(row.state,'pending')
    return row
  }
  const post = ({id,revision,summary_sha256},action='approve') =>
    owner('/agents/api/approvals/'+id+'/'+action,{method:'POST',body:JSON.stringify({revision,summary_sha256})})
  async function decide(row,action) {
    const response = await post(row,action)
    assert.equal(response.status,200)
    return (await response.json()).approval
  }
  return {...worker,read,apply,raw,get,request,post,decide,writes,reads}
}
