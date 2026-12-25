import { readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { ownerKeys, ownerBindings, ownerClaim } from '../node_modules/@runeditrun/rer/cli/hosted-owner.mjs'
import { cookies, openFromBusiness } from './business-open.mjs'
import { splitSqlStatements } from '../scripts/delivery/base/sql-statements.mjs'
import spec from '../management/integration/deployment-spec.json' with {type:'json'}
import deploy from '../deploy.json' with {type:'json'}
import setup from '../rer-setup.json' with {type:'json'}
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { AuthStore } from '../src/modules/operator-auth/accounts/store.mjs'
import { oaSessions } from '../src/modules/operator-auth/accounts/oa.mjs'
import { configure } from '../src/modules/operator-auth/config.mjs'
import { paired, person } from './paired.mjs'
import config from '../dist/server/wrangler.json' with {type:'json'}
const require = createRequire(resolve('package.json'))
export const { Request, Response, Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler'))('miniflare')
export async function campaignWorker(t, edge, instant, broker = false, reporting = {}, baseline) {
  const keys = await ownerKeys(process.cwd(),{},person)
  const claim = setup.steps.find(s=>s.type==='owner-claim')
  const bindings = ownerBindings(keys,{claim,native:{},email:person.email})
  const origin = bindings.RER_OWNER_CLAIM_APP_ORIGIN
  function workerModules(server) {
    const files = [config.main,...readdirSync(resolve(server,'assets')).filter(s=>s.endsWith('.js')).map(s=>'assets/'+s)]
    return files.map(path=>({type:'ESModule',path:resolve(server,path)}))
  }
  const google = Object.fromEntries(deploy.secrets.filter(s=>s.binding.startsWith('TRIVET_GOOGLE_') && s.verifyStandIn)
    .map(s=>[s.binding,s.verifyStandIn]))
  // Fix the isolate's calendar for boundary tests. Keep Date.now() on the same
  // real clock as the signer and D1 for policy and access expiry.
  // A function moves the whole clock instead, by the milliseconds it returns at each start.
  // The caller moves its own clock with it so that signatures and the store agree.
  const calendar = typeof instant === 'function' ? () => `
    const now = Date.now.bind(Date)
    globalThis.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [now()+${instant()}])) }
      static now() { return now()+${instant()} }
    }` : () => `
    globalThis.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [${Date.parse(instant)}])) }
    }`
  // An earlier release shares a clock that moves.
  const modules = server => [...(instant && (!server || typeof instant === 'function') ? [{type:'ESModule',path:resolve(server ?? 'dist/server','calendar.js'),
    contents:calendar()+`\nexport {default} from './${config.main}'\n`}] : []),...workerModules(server ?? 'dist/server')]
  const path = await mkdtemp(resolve(tmpdir(),'trivet-worker-'))
  const SESSION_SECRET = crypto.randomUUID()
  let outbound = 0
  const installationKey = randomBytes(32).toString('hex')
  const brokerToken = crypto.randomUUID()
  const options = server => convertV4MiniflareOptions({
    resourcePersistencePath:path,
    upstream:origin, modulesRoot:resolve(server ?? 'dist/server'),
    modules:modules(server),
    compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
    d1Databases:['DB'], bindings:{...bindings,AUTH_ORIGIN:origin,SESSION_SECRET,
      INSTALLATION_KEY:installationKey,...(!edge ? {} : broker ? {
        TRIVET_AD_NETWORK:'http',TRIVET_AD_NETWORK_URL:'https://broker.invalid',TRIVET_AD_NETWORK_TOKEN:brokerToken,
      } : {TRIVET_AD_NETWORK:'google',...(reporting.bindings ?? google)}),...reporting.settings},
    handleStructuredLogs:reporting.handleStructuredLogs,
    outboundService:edge ?? (()=>{ outbound++; throw Error('Unexpected outbound request') }),
  })
  let worker = new Miniflare(options(baseline?.server))
  t.after(async()=>{
    await worker.dispose()
    await rm(path,{recursive:true,force:true})
    assert.equal(outbound,0)
  })
  let cookie, opened = false
  async function restart(server) {
    await worker.dispose()
    worker = new Miniflare(options(server))
    // After the update the owner opens Trivet from the Business once, before the next yes.
    if (baseline && !server && !opened && bindings.RER_BUSINESS_TRUST && cookie) await signIn()
  }
  const database = () => worker.getD1Database('DB')
  const db = await database()
  for (const {sql} of baseline?.migrations ?? spec.migrations) await db.batch(splitSqlStatements(sql).map(s=>db.prepare(s)))
  const {claimToken} = await ownerClaim({claim,hosted:{origin},keys,email:person.email})
  const send = async req => worker.dispatchFetch(req.url,{
    method:req.method,headers:{...Object.fromEntries(req.headers),host:new URL(origin).host},
    body:req.body ? await req.text() : undefined,redirect:'manual',duplex:'half',
  })
  const claimed = await send(new Request(origin+claim.path,{method:'POST',
    headers:{origin,'cf-connecting-ip':'192.0.2.4',host:new URL(origin).host,'content-type':'application/json'},
    body:JSON.stringify({token:claimToken,displayName:'Lee',returnTo:'/app'})}))
  assert.equal(claimed.status,303)
  const agent = paired(send,origin,keys)
  const {bind,policy} = agent
  if (baseline?.local) {
    // Keep the claimed native session, then run as a standalone installation.
    for (const name of Object.keys(bindings))
      if (name.startsWith('RER_OWNER_CLAIM_') || name==='RER_BUSINESS_TRUST') delete bindings[name]
    await restart()
  } else {
    await bind()
    await baseline?.beforePolicy?.(agent,db)
    await policy()
  }
  // Deliver a valid newer settings document under another synthetic installation,
  // then remount the original configuration over the same persistent database.
  async function mismatchedSettings() {
    const trust=bindings.RER_BUSINESS_TRUST
    const subject=crypto.randomUUID()
    bindings.RER_BUSINESS_TRUST=JSON.stringify({...JSON.parse(trust),subject})
    await restart()
    await bind(false,subject)
    bindings.RER_BUSINESS_TRUST=trust
    await restart()
  }
  cookie = cookies(claimed)
  const client = cookie => (path,init={}) => send(new Request(origin+path,{...init,headers:{cookie,origin,'content-type':init.type ?? 'application/json'}}))
  // The claim's own session only reads once Trivet is linked. A yes needs an Open from the Business, as in the product.
  // fetch cannot say that it is a page navigation, so these requests go out as plain HTTP.
  async function signIn() {
    const loopback = await worker.ready
    opened = true
    cookie = await openFromBusiness({db:await database(),keys,origin,send:(path,{method,headers,body}) => new Promise((resolve,reject) => {
      httpRequest(new URL(path,loopback),{method,headers:{...headers,'mf-original-url':origin+path}},response => {
        const found = new Headers()
        for (const [name,value] of Object.entries(response.headers)) for (const one of [value].flat()) found.append(name,one)
        response.resume().on('end',() => resolve({status:response.statusCode,headers:found}))
      }).on('error',reject).end(body)
    })})
  }
  // A published version starts from its claim. Its owner opens Trivet from the Business after the update, in restart().
  if (!baseline) await signIn()
  // A session as a mailed link begins one, for a synthetic operator and without the mail.
  async function operator(id) {
    const store = new AuthStore(await database())
    const config = configure({origin,SESSION_SECRET,OWNER_EMAIL:person.email})
    const sessions = oaSessions({config,store,clock:Date.now})
    const session = await sessions.newSession('native',id)
    const {version} = await store.operator(id)
    const record = await store.issue({operatorId:id,expectedVersion:version,kind:'native',session,now:Date.now()})
    return client(sessions.completed(session,record,'/agents').cookie.split(';')[0])
  }
  /** The hourly job. */
  const hour = async () => (await worker.getWorker()).scheduled({cron:deploy.crons[0]})
  return {...agent,hour,send,origin,mismatchedSettings,restart,stop:()=>bind(true),signIn,owner:(...request)=>client(cookie)(...request),claimed:client(cookies(claimed)),database,operator,unsigned:client('')}
}

export async function policySnapshot(database) {
  const db = await database()
  const tables = ['agent_door_state','agent_door_events','agent_door_approvals','agent_door_reviews',
    'agent_door_access_revocations','agent_door_usage','agent_door_audit','agent_door_calls','trivet_budget_drafts','bs_settings']
  return JSON.stringify((await db.batch(tables.map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid')))).map(r=>r.results))
}
