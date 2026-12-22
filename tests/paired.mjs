import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { accessToken, autonomousPolicy, policyEnvelope, renewalEnvelope, seconds, signJws } from '../node_modules/@runeditrun/rer/modules/agent-door/conformance/crypto.mjs'
import surface from '../agent-surface.json' with {type:'json'}

export const person = {email:'analyst@example.invalid',sub:'analyst'}
export const proposal = {
  month:'2027-04',newSpendMicros:0,
  rationale:'Confirm parts availability & service capacity before advertising the spring range.',
  revisit:'2027-04-15',
}

export function paired(request, origin, keys) {
  const {pair,kid,installationId,business,issuer} = keys
  const context = {signer:{privateKey:pair.privateKey,kid,installationId,issuer},person,origin,business,
    surface,agentId:'planner',consent:crypto.randomUUID(),seq:0,revision:0}
  const post = (path,body,headers={}) => request(new Request(origin+path,{
    method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),
  }))
  let settingsRevision=0
  async function bind(detached=false,sub=installationId) {
    const iat = seconds()
    const settings = await signJws(pair.privateKey,kid,'rer-business-settings+jwt',{
      v:1,iss:issuer,aud:origin,sub,business,email:person.email,owner_id:person.sub,
      jti:crypto.randomUUID(),iat,exp:iat+300,rev:++settingsRevision,values:{},logo:null,team:null,...(detached?{detached}:{}),
    })
    assert.equal((await post('/api/rer/business-settings',{settings})).status,200)
  }
  async function wrongBusiness() {
    const {policy}=await policyEnvelope({...context,business:crypto.randomUUID()},autonomousPolicy())
    return post('/api/rer/agent-policy',{policy})
  }
  let adopted
  async function policy(paused=false,document=autonomousPolicy(),revoked) {
    const {policy,payload} = await policyEnvelope(context,document,{paused,revoked})
    assert.equal((await post('/api/rer/agent-policy',{policy})).status,200)
    Object.assign(context,{seq:payload.seq,revision:payload.revision})
    adopted = payload
  }
  // The Business re-signs the policy already adopted every few minutes.
  async function renew() {
    const {policy,payload} = await renewalEnvelope(context,adopted)
    assert.equal((await post('/api/rer/agent-policy',{policy})).status,200)
    adopted = payload
  }
  // Sign the revision for the decoded integer, but preserve every original
  // digit and escaped member in the separately authenticated delivery.
  async function deliverSource(source,{duplicateWrapper=false}={}) {
    const {payload} = await policyEnvelope(context,JSON.parse(source))
    const encode = text => Buffer.from(text).toString('base64url')
    const header = JSON.stringify({alg:'ES256',typ:'rer-agent-policy+jwt',kid})
    const claims = JSON.stringify({...payload,document:null}).replace('"document":null',()=>'"document":'+source)
    const input = encode(header)+'.'+encode(claims)
    const signature = await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,Buffer.from(input))
    const compact = input+'.'+encode(signature)
    const path = '/api/rer/agent-policy'
    const response = duplicateWrapper ? await request(new Request(origin+path,{
      method:'POST',headers:{'content-type':'application/json'},
      body:'{"polic\\u0079":null,"policy":'+JSON.stringify(compact)+'}',
    })) : await post(path,{policy:compact})
    if (response.ok) Object.assign(context,{seq:payload.seq,revision:payload.revision})
    return {response,digest:createHash('sha256').update(compact).digest('hex')}
  }
  // Keep the same signed credential across requests, role changes and Worker restarts.
  async function credential(scope,sponsor=person,agentId=context.agentId,lifetime=300,audience=origin) {
    const jti = crypto.randomUUID(), exp = seconds()+lifetime
    const token = await accessToken({...context,person:sponsor,agentId,origin:audience},{scope,jti,exp})
    const send = (method,params={},headers={}) => post('/mcp',{jsonrpc:'2.0',id:1,method,params},{...headers,authorization:'Bearer '+token})
    send.consent = context.consent
    send.retire = async () => {
      const iat = seconds()
      const revocation = await signJws(pair.privateKey,kid,'rer-agent-access-revocation+jwt',{
        iss:issuer,aud:origin,installation_id:installationId,business,token_id:jti,token_exp:exp,iat,exp:iat+60,
      })
      assert.equal((await post('/api/rer/agent-access/revoke',{revocation})).status,200)
    }
    return send
  }
  async function rpc(client,method,params={}) {
    const send = typeof client==='string' ? await credential(client) : client
    const response = await send(method,params)
    const {result,error} = await response.json()
    return error ? {code:error.data?.code,status:response.status} : result
  }
  async function call(client,name,args) {
    const response = await rpc(client,'tools/call',{name:'trivet.'+name,arguments:args})
    const refusal = response._meta?.['com.runeditrun/error']
    if (response.structuredContent || !refusal) return response.structuredContent ?? response
    let words = {}
    try { words = JSON.parse(response.content[0].text) } catch {}
    return {...words,...refusal}
  }
  return {bind,policy,renew,deliverSource,rpc,call,credential,wrongBusiness,
    freshConsent() { context.consent=crypto.randomUUID() }}
}
