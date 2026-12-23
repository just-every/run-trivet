import type { Bindings } from '../../auth.server'
import { defineTool, prepareBearerWrite, ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { campaignAuthority, permit } from '../authority.ts'
import { adsHeaders, checkFresh, ReadFailure, version } from './google-access.ts'
import { hash } from './store.ts'

type Args = Record<string,unknown>
const inputSchema = {type:'object' as const,additionalProperties:false,required:['account','campaignId'],properties:{
  account:{type:'string',pattern:'^[0-9]{10}$'}, campaignId:{type:'string',pattern:'^[1-9][0-9]{0,18}$'},
}}
const clauses = ['ADS-CHANGE-001','ADS-AGENT-001']
const sensitive = {class:'sensitive' as const,facts:{kind:'advertising',measure:1}}
const unknowns = {observedDelivery:null, spendMicros:null}
const reason = (e: unknown) => e instanceof ReadFailure ? e.message : 'provider_unavailable'

// Independent opt-in. Never promote a reporting bearer or the broker connection.
function connection(env: Bindings, args: Args, ctx: ToolContext) {
  permit(ctx.person)
  const {account,campaignId} = args
  if (typeof account !== 'string' || !/^\d{10}$/.test(account) ||
      typeof campaignId !== 'string' || !/^[1-9]\d{0,18}$/.test(campaignId) || BigInt(campaignId)>9223372036854775807n)
    throw new ToolRefusal('invalid_arguments','Supply only the exact Google client and campaign IDs as decimal strings.')
  const token = env.TRIVET_GOOGLE_PAUSE_ACCESS_TOKEN
  const login = env.TRIVET_GOOGLE_LOGIN_CUSTOMER_ID
  if (!token?.trim() || token.trim() === env.TRIVET_GOOGLE_ACCESS_TOKEN?.trim() ||
      token.trim() === env.TRIVET_GOOGLE_REFRESH_TOKEN?.trim() ||
      !env.TRIVET_GOOGLE_PAUSE_CUSTOMER_ID || login !== undefined && !/^\d{10}$/.test(login))
    throw new ToolRefusal('network_not_connected','The operator must configure dedicated Google pause access. See docs/google-pause.md.')
  if (account !== env.TRIVET_GOOGLE_PAUSE_CUSTOMER_ID || account !== env.TRIVET_GOOGLE_CUSTOMER_ID)
    throw new ToolRefusal('forbidden','This Google client is not connected for pause.')
  const customer = 'customers/'+account
  const resourceName = customer+'/campaigns/'+campaignId
  async function post(method: string, payload: unknown) {
    const response = await fetch('https://googleads.googleapis.com/'+version+'/'+customer+'/'+method,{
      method:'POST',redirect:'manual',signal:AbortSignal.timeout(15000),
      headers:{...adsHeaders(env),Authorization:'Bearer '+token},
      body:JSON.stringify(payload),
    })
    if (response.status === 400) throw new ReadFailure('invalid_request')
    if (response.status === 429) throw new ReadFailure('rate_limited')
    if ([401,403].includes(response.status)) throw new ReadFailure('access_denied')
    if (response.status !== 200) throw new ReadFailure('provider_error')
    checkFresh(response,ctx.now())
    return response.json<Record<string,unknown>>()
  }
  async function observe() {
    const page = await post('googleAds:search',{
      query:'SELECT customer.resource_name, customer.id, customer.status, campaign.resource_name, campaign.id, campaign.status FROM campaign WHERE campaign.id = '+campaignId,
      searchSettings:{returnTotalResultsCount:true},
    })
    if ('error' in page || 'partialFailureError' in page || 'nextPageToken' in page || page.totalResultsCount !== '1' ||
        !Array.isArray(page.results) || page.results.length !== 1) throw new ReadFailure('incomplete_selection')
    const row = page.results[0]
    if (row?.customer?.id !== account || row.customer.resourceName !== customer ||
        row?.campaign?.id !== campaignId || row.campaign.resourceName !== resourceName)
      throw new ReadFailure('identity_mismatch')
    const accountStatus: string = row.customer.status, campaignStatus: string = row.campaign.status
    if (!['ENABLED','CANCELED','SUSPENDED','CLOSED'].includes(accountStatus) ||
        !['ENABLED','PAUSED','REMOVED'].includes(campaignStatus)) throw new ReadFailure('unknown_status')
    return {accountStatus,campaignStatus,asOf:new Date(ctx.now()).toISOString()}
  }
  async function mutate() {
    const reply = await post('campaigns:mutate',{operations:[{update:{resourceName,status:'PAUSED'},updateMask:'status'}]})
    if ('error' in reply || 'partialFailureError' in reply || !Array.isArray(reply.results) ||
        reply.results.length !== 1 || reply.results[0]?.resourceName !== resourceName)
      throw new ReadFailure('mutation_unconfirmed')
    return 'acknowledged'
  }
  return {resourceName,observe,mutate}
}

// Only a definitive rejection can close an attempt without observing PAUSED.
const rejected = ['invalid_request','rate_limited','access_denied']
type Attempt = {request:string;started:string;response:string|null;confirmed:string|null}
function pending(attempt: Attempt | null) {
  return !!attempt && !attempt.confirmed && !rejected.includes(attempt.response ?? '')
}

// A restored backup numbers its rows anew. By row number alone, an old settled attempt could hide an uncertain one.
const newest = 'ORDER BY started DESC,rowid DESC LIMIT 1'
async function latest(ctx: ToolContext, resource: string) {
  return ctx.db.prepare(`SELECT request,started,response,confirmed FROM trivet_google_pauses WHERE resource=? ${newest}`)
    .bind(resource).first<Attempt>()
}

async function execute(env: Bindings, args: Args, ctx: ToolContext, admitted: string, checkReader: ((ctx: ToolContext) => Promise<void>) | null) {
  const write = checkReader === null
  const {resourceName,observe,mutate} = connection(env,args,ctx)
  const base = {resourceName,...unknowns}
  async function check() {
    if (checkReader) await checkReader(ctx)
    const current = await ctx.db.prepare(`SELECT 1 FROM agent_door_audit a JOIN oa_operators o ON o.id=?
      WHERE a.id=? AND a.agent=? AND json_extract(a.row,'$.tombstone') IS NULL
      AND lower(o.email)=lower(?) AND o.role=? AND o.status='active'`)
      .bind(ctx.person.id,ctx.operationId,ctx.agent.id,ctx.person.email,ctx.person.role).first()
    if (!current || await campaignAuthority(ctx) !== admitted || write && !await prepareBearerWrite(ctx,'SELECT 1 WHERE').first())
      throw new ToolRefusal('authority_changed','Recheck access and read current state. Never resend an uncertain pause.')
  }
  const previous = await latest(ctx,resourceName)
  await check()
  let before
  try { before = await observe() }
  catch (error) {
    await check()
    return {...base,state:'read_failed',reason:reason(error),providerWrites:0}
  }
  await check()
  if (!write) {
    // A fresh PAUSED observation can settle an earlier lost answer. Never
    // settle a newer dispatch from an observation begun before it.
    if (previous?.response && pending(previous) && before.campaignStatus === 'PAUSED')
      await ctx.db.prepare('UPDATE trivet_google_pauses SET confirmed=? WHERE request=? AND confirmed IS NULL')
        .bind(before.asOf,previous.request).run()
    const attempt = await latest(ctx,resourceName)
    await check()
    if (previous?.request !== attempt?.request || previous?.response !== attempt?.response ||
        before.campaignStatus !== 'PAUSED' && previous?.confirmed !== attempt?.confirmed) return {...base,state:'read_failed',reason:'concurrent_change'}
    return {...base,state:'observed',...before,attempt,pending:pending(attempt),
      reversed:!!attempt?.confirmed && before.campaignStatus === 'ENABLED'}
  }
  if (pending(previous))
    return {...base,before,state:'pending',providerWrites:0,attempt:previous}
  if (before.accountStatus !== 'ENABLED' || before.campaignStatus !== 'ENABLED')
    return {...base,before,state:'unchanged',providerWrites:0}
  if (args.afterRequest !== previous?.request)
    return {...base,before,state:'prior_attempt_changed',providerWrites:0}
  if (!ctx.idempotencyKey) throw new ToolRefusal('idempotency_key_required','A pause needs an idempotency key.')
  const request = await hash('trivet.campaign.google_pause',ctx.person.id,ctx.agent.id,ctx.idempotencyKey)
  const claim = prepareBearerWrite(ctx,`INSERT OR IGNORE INTO trivet_google_pauses(request,operation,resource,started)
    SELECT ?,?,?,? WHERE (SELECT request FROM trivet_google_pauses WHERE resource=? ${newest}) IS ? AND`,
    request,ctx.operationId,resourceName,before.asOf,resourceName,previous?.request ?? null)
  const result = ctx.approvalBatch ? (await ctx.approvalBatch(claim))[0] : await claim.run()
  if (!result.meta.changes) throw new ToolRefusal('conflict','Read current state before considering any further action.')
  // From this point a crash must leave a durable block, even without a receipt.
  await check()
  const response = await mutate().catch(reason)
  await ctx.db.prepare('UPDATE trivet_google_pauses SET response=? WHERE request=?').bind(response,request).run()
  await check()
  const receipt = {...base,before,request,response,providerWrites:1}
  if (rejected.includes(response)) return {...receipt,state:'rejected'}
  let after
  try { after = await observe() }
  catch (error) {
    await check()
    return {...receipt,state:'pending',reason:reason(error)}
  }
  await check()
  if (after.campaignStatus !== 'PAUSED') return {...receipt,after,state:'pending'}
  await ctx.db.prepare('UPDATE trivet_google_pauses SET confirmed=? WHERE request=? AND confirmed IS NULL')
    .bind(after.asOf,request).run()
  await check()
  return {...receipt,after,state:'paused'}
}

export function googlePauseTools(env: Bindings, checkReader: (ctx: ToolContext) => Promise<void>) {
  const admissions = new WeakMap<Args,string>()
  const target = (args: Args,ctx: ToolContext) => ({kind:'google_campaign',id:connection(env,args,ctx).resourceName})
  const common = {clauses,inputSchema,outputSchema:{type:'object'},untrusted:true,target}
  async function admit(ctx: ToolContext) {
    const current = await campaignAuthority(ctx)
    if (!current) throw new ToolRefusal('authority_changed','Campaign authority is no longer current.')
    return current
  }
  return [
    defineTool({...common,name:'trivet.campaign.google_state',title:'Check one Google Ads campaign',
      description:'Use the dedicated pause connection under separate inspection authority. Read exact Google client and campaign status and the last direct pause attempt. Check pending and reversed. Status proves neither delivery nor spend.',
      scope:'google:inspect',readOnly:true,classes:['sensitive'],
      classify(args,ctx) { connection(env,args,ctx); return [sensitive] },
      async run(args,ctx) {
        const result = await execute(env,args,ctx,await admit(ctx),checkReader)
        if (ctx.approvers.length && result.state === 'read_failed')
          throw new ToolRefusal('read_failed','The approved campaign observation is unavailable.')
        return {result}
      },
    }),
    defineTool({...common,name:'trivet.campaign.google_pause',title:'Pause one enabled Google Ads campaign',
      description:'Direct Google pause only. Requires a management-eligible OAuth project, dedicated edit access and idempotency_key. Check google_state before and after. After a confirmed reversal or rejection, a new decision must cite the previous attempt.request as afterRequest. Never resend to recover a missing answer. See docs/google-pause.md.',
      inputSchema:{...inputSchema,properties:{...inputSchema.properties,afterRequest:{type:'string',pattern:'^[a-f0-9]{64}$'}}},
      scope:'google:pause',readOnly:false,classes:['live','sensitive'],
      classify(args,ctx) { connection(env,args,ctx); return [{class:'live',facts:{measure:1,service:'google-ads'}},sensitive] },
      async summary(args,ctx) {
        const {resourceName} = connection(env,args,ctx)
        admissions.set(args,await admit(ctx))
        return {target:{id:resourceName},items:['Google Ads • Enabled client and campaign only','Campaign status ENABLED → PAUSED',
          'Known here by its ID only. Its name and status were not read, so check the ID in Google Ads.','No budget change',
          ...(args.afterRequest ? ['New decision after '+args.afterRequest] : ['First attempt'])]}
      },
      async run(args,ctx) {
        const admitted = admissions.get(args)
        if (!admitted) throw new ToolRefusal('approval_evidence_changed','Review the campaign again.')
        admissions.delete(args)
        return {result:await execute(env,args,ctx,admitted,null)}
      },
    }),
  ]
}
