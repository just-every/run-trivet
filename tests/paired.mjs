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

// A held answer also carries what the owner's Business needs to show it on their Today: ids, digests and classes with
// their measure, and nothing else. Take that part out of a copy, so that a test can check the rest and the part apart.
export function splitHeld(answer) {
  const own = 'com.runeditrun/business-request'
  // A record that is read as a resource answers with an error, which has it in the same two places.
  const rest = structuredClone(answer), refused = rest.error?.data, meta = (rest.result ?? refused)?._meta, error = meta?.['com.runeditrun/error']
  const request = meta?.[own] ?? error?.business_request
  if (!request) return {rest}
  if (refused) {
    assert.deepEqual(refused.business_request,request)
    delete refused.business_request
    delete meta[own]
  } else if (meta[own]) delete meta[own]
  else {
    const words = JSON.parse(rest.result.content[0].text)
    assert.deepEqual(words.business_request,request)
    delete error.business_request
    delete words.business_request
    rest.result.content[0].text = JSON.stringify(words)
  }
  assert.deepEqual(Object.keys(request.arguments).sort(),['actor','business','classes','decision','effect','expires_at','id','installation',
    'native_owner','owner','policy','rule','summary_sha256','tool','url'])
  return {rest,request:JSON.stringify(request).replaceAll('"measure"','""')}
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
    // The door adds its own line about words from outside to an answer. What Trivet answered is the rest.
    const {_notice,...answer} = response.structuredContent ?? response
    if (response.structuredContent || !refusal) return answer
    let words = {}
    try { words = JSON.parse(response.content[0].text) } catch {}
    return {...words,...refusal}
  }
  // The Business reads one waiting request to show it on its owner's Today.
  async function today({id,decision,actor},claims={}) {
    const iat = seconds()
    const pull = await signJws(pair.privateKey,kid,'rer-native-approval-read+jwt',{
      v:1,iss:issuer,aud:origin,sub:installationId,business,owner:person.sub,manager:actor,approval:id,decision,
      jti:crypto.randomUUID(),iat,exp:iat+60,...claims,
    })
    const response = await post('/api/rer/native-approval-read',{pull},{'rer-business-today':'v1',
      'rer-native-approval-owner-authority':'v1','rer-native-approval-policy-change':'v1'})
    return {status:response.status,...await response.json()}
  }
  return {bind,policy,renew,today,deliverSource,rpc,call,credential,wrongBusiness,
    freshConsent() { context.consent=crypto.randomUUID() }}
}
