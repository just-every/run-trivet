import type { Bindings } from '../../auth.server'
import { defineTool, ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { campaignAuthority, permit } from '../authority.ts'
import { googleReporting, ReadFailure, version } from './google-access.ts'

const date = {type:'string',pattern:'^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$'}
const localDate = (s:unknown): s is string => typeof s === 'string' && new RegExp(date.pattern).test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s

function interval(env:Bindings, args:Record<string,unknown>, ctx:ToolContext) {
  permit(ctx.person)
  const {account,from,through} = args
  if (typeof account !== 'string' || !/^\d{10}$/.test(account) || !localDate(from) || !localDate(through) ||
      from > through || Date.parse(through)-Date.parse(from) > 30*86400000)
    throw new ToolRefusal('invalid_arguments','Use the client ID and 1–31 completed local calendar days inclusive.')
  if (account !== env.TRIVET_GOOGLE_CUSTOMER_ID)
    throw new ToolRefusal('forbidden','This Google client is not connected.')
  return {account,from,through}
}

function integer(value:unknown) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(value) || BigInt(value)>9223372036854775807n)
    throw new ReadFailure('invalid_integer')
  return value
}

type Row = {
  customer:{id:string;resourceName:string;currencyCode:string;timeZone:string;status:string}
  campaign?:{id:string;resourceName:string;name:string;status:string}
  segments?:{date:string}
  metrics?:{costMicros:string;clicks:string;impressions:string;conversions:number}
}
function evidence(row:Row) {
  const {costMicros,clicks,impressions,conversions} = row.metrics ?? {}
  if (typeof conversions !== 'number' || !Number.isFinite(conversions)) throw new ReadFailure('missing_conversions')
  return {costMicros:integer(costMicros),clicks:integer(clicks),impressions:integer(impressions),conversions}
}
type Day = ReturnType<typeof evidence> & {date:string;campaignStatus:string}
type Campaign = {
  campaignId:string;resourceName:string;name:string|null;campaignStatus:string
  interval:ReturnType<typeof evidence>;daily:Day[]
}

// Unsegmented totals include campaigns Google may omit entirely at daily grain.
// Never add the two grains or treat a missing day as an observed zero.
function reconcile(c:Campaign, days:number) {
  for (const key of ['costMicros','clicks','impressions'] as const)
    if (c.daily.reduce((sum,d)=>sum+BigInt(d[key]),0n) !== BigInt(c.interval[key]))
      throw new ReadFailure('daily_mismatch')
  const conversions = c.daily.reduce((sum,d)=>sum+d.conversions,0)
  if (!Number.isFinite(conversions) || Math.abs(conversions-c.interval.conversions)>1e-8*Math.max(1,Math.abs(conversions)))
    throw new ReadFailure('daily_mismatch')
  const zero = (m:ReturnType<typeof evidence>) =>
    m.costMicros==='0' && m.clicks==='0' && m.impressions==='0' && m.conversions===0
  return {...c,unobservedDays:days-c.daily.length,statusChanged:c.daily.some(d=>d.campaignStatus!==c.campaignStatus),
    activity:zero(c.interval) && c.daily.every(zero) ? 'zero' : 'observed'}
}

const fields = 'customer.resource_name, customer.id, customer.status, customer.currency_code, customer.time_zone'
const metrics = 'metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions'
const campaign = 'campaign.resource_name, campaign.id, campaign.status'

async function discover(env:Bindings, ctx:ToolContext, input:ReturnType<typeof interval>, reader:()=>Promise<void>) {
  const {account,from,through} = input
  const customer = 'customers/'+account
  const started = ctx.now()
  const source = {provider:'google',version,...input,startedAt:new Date(started).toISOString(),providerWrites:0}
  const admission = await campaignAuthority(ctx)
  async function guard() {
    await reader()
    const current = await ctx.db.prepare(`SELECT 1 FROM agent_door_audit a JOIN oa_operators o ON o.id=?
      WHERE a.id=? AND a.agent=? AND json_extract(a.row,'$.tombstone') IS NULL
      AND json_extract(a.row,'$.tool')='trivet.campaign.google_inventory'
      AND json_extract(a.row,'$.revision')=(SELECT json_extract(envelope,'$.revision') FROM agent_door_state WHERE id=1)
      AND lower(o.email)=lower(?) AND o.role=? AND o.status='active'`)
      .bind(ctx.person.id,ctx.operationId,ctx.agent.id,ctx.person.email,ctx.person.role).first()
    if (!current || !admission || await campaignAuthority(ctx) !== admission)
      throw new ToolRefusal('authority_changed','Check current inventory authority before reading again.')
  }
  const access = googleReporting(env,ctx,account,guard)
  if (!access) throw new ToolRefusal('network_not_connected','Configure Google reporting access for the client.')
  const {search,sensitive} = access
  const pages = {metadata:0,inventory:0,daily:0}
  let phase:keyof typeof pages = 'metadata'
  const tokens = new Set<string>()
  async function collect(query:string, accept:(row:Row)=>void) {
    let count:string|undefined, pageToken:string|undefined, seen=0
    do {
      if (ctx.now()-started>60000) throw new ReadFailure('stale_response')
      if (pages[phase]>=10) throw new ReadFailure('page_limit')
      const response = await search(JSON.stringify({query,searchSettings:{returnTotalResultsCount:true},pageToken}))
      const stamp = response.headers.get('date')
      const age = Number(response.headers.get('age'))
      if (!(age>=0 && age<=60) || stamp!==null && !(Math.abs(ctx.now()-Date.parse(stamp))<=60000))
        throw new ReadFailure('stale_response')
      const page = await response.json<{results?:Row[];totalResultsCount:string;nextPageToken?:string}>()
      if ('error' in page || 'partialFailureError' in page) throw new ReadFailure('provider_error')
      count ??= integer(page.totalResultsCount)
      if (phase==='metadata' && (count!=='1' || page.nextPageToken!==undefined))
        throw new ReadFailure('missing_customer')
      const rows = page.results===undefined && count==='0' ? [] : page.results
      if (page.totalResultsCount!==count || !Array.isArray(rows) || rows.length>10000 ||
          BigInt(count)>20000n || seen+rows.length>Number(count) || !rows.length && count!=='0')
        throw new ReadFailure('incomplete_page')
      for (const row of rows) accept(row)
      pages[phase]++
      seen+=rows.length
      pageToken=page.nextPageToken
      if (pageToken!==undefined) {
        if (typeof pageToken!=='string' || !pageToken || tokens.has(pageToken) || seen>=Number(count))
          throw new ReadFailure('invalid_pagination')
        tokens.add(pageToken)
      } else if (seen!==Number(count)) throw new ReadFailure('incomplete_page')
    } while (pageToken)
  }
  try {
    let metadata:Row['customer']|undefined
    await collect('SELECT '+fields+' FROM customer',row=>{
      if (metadata || row.customer?.id!==account || row.customer.resourceName!==customer)
        throw new ReadFailure('customer_mismatch')
      metadata=row.customer
    })
    if (!metadata) throw new ReadFailure('missing_customer')
    const {currencyCode:currency,timeZone,status:accountStatus} = metadata
    if (typeof currency!=='string' || !/^[A-Z]{3}$/.test(currency) || typeof timeZone!=='string' || !timeZone ||
        !['ENABLED','CANCELED','SUSPENDED','CLOSED'].includes(accountStatus)) throw new ReadFailure('invalid_metadata')
    const today = new Intl.DateTimeFormat('sv-SE',{timeZone,dateStyle:'short'}).format(new Date(started))
    if (!localDate(today) || through>=today) throw new ReadFailure('interval_not_closed')
    const campaigns = new Map<string,Campaign>()
    const range = " FROM campaign WHERE campaign.status IN ('ENABLED', 'PAUSED', 'REMOVED') AND segments.date BETWEEN '"+from+"' AND '"+through+"'"
    function identity(row:Row) {
      const c = row.campaign, a = row.customer
      if (a?.id!==account || a.resourceName!==customer || a.currencyCode!==currency || a.timeZone!==timeZone ||
          a.status!==accountStatus || !c || integer(c.id)==='0' || c.resourceName!==customer+'/campaigns/'+c.id ||
          !['ENABLED','PAUSED','REMOVED'].includes(c.status)) throw new ReadFailure('identity_mismatch')
      return c
    }
    phase='inventory'
    await collect(`SELECT ${fields}, ${campaign}, campaign.name, ${metrics}${range} ORDER BY campaign.id`,row=>{
      const {id,resourceName,name,status} = identity(row)
      if (campaigns.has(id) || row.segments!==undefined) throw new ReadFailure('ambiguous_campaign')
      campaigns.set(id,{campaignId:id,resourceName,campaignStatus:status,interval:evidence(row),daily:[],
        name:typeof name==='string' && name.trim() && name.length<=512 ? name : null})
    })
    const inventoryAsOf = new Date(ctx.now()).toISOString()
    phase='daily'
    const seen = new Set<string>()
    await collect(`SELECT ${fields}, ${campaign}, segments.date, ${metrics}${range} ORDER BY campaign.id, segments.date`,row=>{
      const {id,status} = identity(row)
      const item = campaigns.get(id), day = row.segments?.date
      if (!item || !localDate(day) || day<from || day>through || Object.keys(row.segments!).length!==1)
        throw new ReadFailure('unexpected_day')
      if (seen.has(id+'/'+day)) throw new ReadFailure('duplicate_day')
      seen.add(id+'/'+day)
      item.daily.push({date:day,campaignStatus:status,...evidence(row)})
    })
    const days = 1 + (Date.parse(through)-Date.parse(from))/86400000
    const result = {...source,pages,currency,timeZone,accountStatus,inventoryAsOf,asOf:new Date(ctx.now()).toISOString(),
      status:campaigns.size ? 'complete' : 'empty',campaigns:[...campaigns.values()].map(c=>reconcile(c,days)),
      limitations:'Missing dates are unobserved. Status is at read time. Google attributed conversions can change and do not establish profit or savings.'}
    // Check after the last page, including tokens and refreshed credentials learned late.
    const cursors = [...tokens]
    if (sensitive(JSON.stringify(result)) || result.campaigns.some(({name})=>
        name && (sensitive(name) || cursors.some(token=>name.includes(token)))))
      throw new ReadFailure('unsafe_response')
    if (ctx.now()-started>60000) throw new ReadFailure('stale_response')
    await guard()
    return result
  } catch (error) {
    await guard()
    if (error instanceof ToolRefusal) throw error
    const reason = error instanceof ReadFailure ? error.message : 'unusable_response'
    if (ctx.approvers.length) throw new ToolRefusal('read_failed','Approved inventory unavailable.',{reasons:[reason]})
    const partial = pages[phase]>0 || reason==='incomplete_page'
    return {...source,pages,phase,status:partial ? 'partial' : 'read_failed',reason}
  }
}

export function googleInventory(env:Bindings, reader:(ctx:ToolContext)=>Promise<void>) {
  return defineTool({
    name:'trivet.campaign.google_inventory',title:'Find Google Ads campaigns by client',
    description:'Read one client over 1–31 completed local days inclusive. Check complete pages, observed statuses, exact interval micros and daily coverage. Verify the pair separately with google_state. See docs/google-inventory.md.',
    scope:'google:inventory',readOnly:true,untrusted:true,classes:['sensitive'],clauses:['ADS-HISTORY-001','ADS-AGENT-001'],
    inputSchema:{type:'object',additionalProperties:false,required:['account','from','through'],
      properties:{account:{type:'string',pattern:'^[0-9]{10}$'},from:date,through:date}},
    outputSchema:{type:'object'},
    target(args,ctx) { return {kind:'google_client',id:'customers/'+interval(env,args,ctx).account} },
    classify(args,ctx) {
      interval(env,args,ctx)
      return [{class:'sensitive',facts:{kind:'advertising',measure:1}}]
    },
    async run(args,ctx) { return {result:await discover(env,ctx,interval(env,args,ctx),()=>reader(ctx))} },
  })
}
