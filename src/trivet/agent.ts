import { googleInventory } from './adbuy/google-inventory.ts'
import { checkGoogleReader } from './adbuy/google-reader.ts'
import { googlePauseTools } from './adbuy/google-pause.ts'
import { agentDecisionId, RevisionConflict, RecordConflict, RecordPaused, save } from './record.ts'
import { canUseTrivet, permit, facts, invalid } from './authority.ts'
import { budgetSave, budgetRead, budgetResource } from './budget/tools.ts'
import { quote } from './adbuy/review.ts'
import { campaignTools } from './adbuy/tools.ts'
import { resultsTool } from './results/tool.ts'
import { jobNames, plan, ingest } from './planning.ts'
import branding from '../branding.json'
import { createAgentDoor, operatorAuthPeople, ToolRefusal, defineTool } from '../modules/agent-door/index.ts'
import type { AgentDoorOptions, Trust, ToolContext, JsonSchemaObject, ToolDefinition } from '../modules/agent-door/index.ts'
import { businessTrust, operatorAuth, type Bindings } from '../auth.server'
import { csvLimit, submission } from './period.ts'
import { checkSize, decisionPage, load, reconcile } from './store.ts'
import { detailMeasure, revisitDetail, revisitPage } from './decision/revisit.ts'
import { parseCsv } from './csv.ts'
import { asCommas } from './semicolons.ts'
import { choices, type Period } from './model.ts'
import { credited } from './credited.ts'
import { reportFigures } from './history/figures.ts'
import { historyImport, historyPreview } from './history/tools.ts'
import { historyExport } from './history/take-out.ts'
import { deletedNotice, deletedRows, personTools } from './people.ts'
import { unlinked } from './decision/coverage.ts'
import { byAd } from './decision/by-ad.ts'
import { lookBack } from './decision/look-back.ts'
import { keepOrigin } from './revisions.ts'
import { applyReview, type ReviewInput } from './decision/review.ts'

const text = {type:'string', minLength:1, maxLength:300}
const csv = {...text, maxLength:csvLimit}
const input = {...text, maxLength:350_000}
const properties = {
  account:text, month:text, currency:text, timeZone:text, extracted:text, asOf:text, qualification:text,
  controlMicros:{type:'integer',minimum:0}, windowDays:{type:'integer',minimum:1,maximum:3650},
  historyCsv:{...csv,description:'Google Ads CSV with Campaign ID, Campaign, Cost, Clicks, Impressions and Conversions. Include Day for daily rows. A Meta Ads Manager campaign export can stay as it is, see docs/exports.md.'},
  evidenceCsv:{...csv,description:'CRM and billing CSV with Contact ID, Deal ID, Receipt ID, Click ID, Campaign ID, Account ID, Interaction date, Qualified date, Won date, Payment date, Booked, Amount, Currency. Put your Account ID on every row, also when nobody knows the ad: without it the money is withheld.'},
}
const review = {
  type:'object',additionalProperties:false,required:['calls','reasons','revisit'],
  description:'Your decision: one call per compared campaign (Pause keeps a paused campaign paused), reasons and a revisit date on or after asOf.',
  properties:{
    calls:{type:'array',minItems:1,items:{type:'object',additionalProperties:false,required:['campaign','choice'],
      properties:{campaign:text,choice:{type:'string',enum:[...choices]}}}},
    reasons:{type:'string',minLength:1,maxLength:3000}, revisit:{type:'string',format:'date'},
  },
}
const decisionId = {type:'string',pattern:'^[a-f0-9]{64}$'}
const inputSchema: JsonSchemaObject = {type:'object',properties:{...properties,review},additionalProperties:false,required:Object.keys(properties)}
const clauses = ['ADS-HISTORY-001','ADS-EVIDENCE-001','ADS-DECISION-001','ADS-AGENT-001']
/** An imported month knows from its whole sheet what the rows sent for one month cannot show. The decision on it keeps that. */
function analyze(args: Record<string,unknown>,ctx: ToolContext,{sheet}: Pick<Period,'sheet'> = {}) {
  permit(ctx.person)
  let input, report
  try { input = {...submission(args),...(sheet ? {sheet} : {})}; report = reconcile(input) }
  catch (error) { throw invalid(error) }
  if (!args.review) return {input,report}
  try {
    const reviewed = applyReview(report,args.review as ReviewInput)
    checkSize(reviewed,input)
    return {input,report:reviewed}
  }
  catch (error) { throw invalid(error,'review') }
}
// v0.1.16 discards unknown top-level arguments but validates nested review
// fields and cursor. A replacement must never become an independent save.
function predecessor(args:Record<string,unknown>) {
  return (args.review as {supersedes?:string} | undefined)?.supersedes
}
/** A saved month keeps its sales file, so a decision made from an older sheet must not bring a deleted customer back. */
async function keepDeleted({evidenceCsv}: {evidenceCsv: string}, {db}: ToolContext) {
  const rows = await deletedRows(db,evidenceCsv)
  if (rows.length) throw new ToolRefusal('person_deleted',deletedNotice(rows)+'. Nothing was saved, because it would bring them back. Take these rows out and send the files again.',{field:'evidenceCsv'})
}
function monthly(record: boolean) {
  return defineTool({
    name:record?'trivet.decision.record':'trivet.decision.compare',
    title:record?'Record monthly decision':'Compare spend and sales',
    description:'Reconcile closed-month spend and sales by interaction date. Use integer millionths for the account control, decimal amounts in both CSVs. Use the comparison fields from trivet.campaign.read or supply a campaign export and independent control. Add review to state your call per campaign. For a campaign bought with trivet.campaign.apply use trivet.campaign.decide, on any day. No provider changes. '+credited+' '+(record?'To revise a saved or imported comparison, use the ID you reviewed as review.supersedes. Cover the same account, month and all prior campaigns. Check replaced in trivet.decision.list even when asOf is unchanged. Omit the ID only for an independent comparison, which can list the same spend twice.':'Preview only.'),
    scope:record?'decisions:write':'decisions:read', readOnly:!record, classes:['sensitive'], clauses,
    // A saved month keeps both files it came from, also when it replaces an earlier one.
    ...(record ? {imports:true as const} : {}),
    inputSchema:record ? {...inputSchema,properties:{...properties,review:{...review,properties:{...review.properties,supersedes:decisionId}},supersedes:false}} : inputSchema, outputSchema:{type:'object'}, untrusted:true,
    classify(args,ctx) {
      permit(ctx.person)
      try { return facts((['evidenceCsv','historyCsv'] as const).reduce((rows,source) => rows+parseCsv(asCommas(String(args[source]),source)).length,0)) }
      catch (error) { throw invalid(error) }
    },
    async summary(args,ctx) {
      const {input,report} = analyze(args,ctx), {review,campaigns} = report
      if (record) await keepDeleted(input,ctx)
      return {target:{name:'Ad account '+input.account},items:[input.month, input.currency,'Historical comparison only',
        ...reportFigures(report,input.evidenceCsv),`Ads file of ${input.extracted}, sales records of ${input.asOf}, ${quote(input.timeZone)}`,
        `Qualified within ${input.windowDays} days: ${quote(input.qualification)}`,
        ...(review ? [...review.calls.map(({campaign,choice},i) => `${choice}: ${quote(campaigns[i].name)} (campaign ${quote(campaign)})`),
          'Reasons: '+quote(review.reasons),'Revisit: '+report.revisit] : ['No call on any campaign']),
        ...(predecessor(args) ? ['Supersedes '+predecessor(args)] : [])]}
    },
    async run(args,ctx) {
      const supersedes = record ? predecessor(args) : undefined, before = supersedes ? (await load(ctx.db,supersedes))?.decision.report : undefined
      const {input,report:compared} = analyze(args,ctx,before?.period)
      if (!record) return {result:{report:compared,unlinked:unlinked(compared)}}
      if (!ctx.idempotencyKey) throw new ToolRefusal('idempotency_key_required','Recording a monthly decision needs an idempotency_key.')
      await keepDeleted(input,ctx)
      const id = await agentDecisionId(ctx.person.id,ctx.agent.id,ctx.idempotencyKey)
      const report = keepOrigin(compared,before)
      if (supersedes) {
        report.revision = {id,supersedes}
        try { checkSize(report,input) } catch (error) { throw invalid(error) }
      }
      try {
        const saved = await save(ctx.db,input,report,{kind:'agent',...ctx.actor},id,ctx)
        return {result:{...saved,url:ctx.origin+'/app?id='+id},resources:[{uri:'trivet://decision/'+id,name:'Monthly comparison'}]}
      } catch (error) {
        if (error instanceof RevisionConflict) throw new ToolRefusal('revision_conflict','Replacement unavailable. Check Pause, current decision ID, account, month and campaign coverage before proceeding.',
          {next:'Check the original recordKey with trivet.decision.list. Then reopen the current comparison and review its figures before proposing another replacement. Never drop review.supersedes to retry.'})
        if (error instanceof RecordPaused) throw new ToolRefusal('agents_paused','Agents are paused in Trivet.')
        if (error instanceof RecordConflict) throw new ToolRefusal('idempotency_conflict','This idempotency_key already recorded a decision with different arguments or review.')
        throw error
      }
    },
  })
}
function position(cursor:unknown) {
  if (typeof cursor!=='string' || cursor==='reviews') return undefined
  return cursor.startsWith('reviews:') ? cursor.slice(8) : cursor
}
const list = defineTool({
  name:'trivet.decision.list', title:'List decisions', description:'List comparisons newest first (50 per page, pass nextCursor as cursor), or supply recordKey alone to check this agent’s record. Start review queries with cursor "reviews" (also required for detail). Use asOf YYYY-MM-DD for current decisions (10 per page, optional status due inclusive, upcoming, missing review, or imported from another tool and never reviewed). Use from and to alone (YYYY-MM, up to 24 months) to see spend, qualified leads and money received per campaign for each saved month, and what no campaign could be credited with, such as the same month last year. byAd adds these months up for each ad, with what its customers still owe. Give the owner says with the figures. receivedMicros is counted so far. pendingReceipts marks an incomplete receipt. A missing amount or currency leaves both limits unknown. An amount without a date can limit the return but adds no cash. Compare returnAtLeast and returnAtMost, including disputed refunds and orders with an unknown ad. A null limit is unknown. If owedInDoubt is true, check the receipts before asking for payment. The owner sees the same table at url. When complete is false, byAd is missing, so ask for fewer months. imports repeats the same undated rows for each import of one sheet, so never add them up. reportedConversions is what the ad platform credits to its ads, not what the ads caused. Use decisionId for saved calls and changes since its explicit predecessor, or add compareTo for a specific baseline. Money in micros.',
  scope:'decisions:read',readOnly:true,classes:['sensitive'],clauses,
  inputSchema:{type:'object',properties:{cursor:{type:'string',pattern:'^([a-f0-9]{64}|reviews(:[a-f0-9]{64})?)$'},asOf:{type:'string',format:'date'},
    from:{type:'string',pattern:'^[0-9]{4}-[0-9]{2}$'},to:{type:'string',pattern:'^[0-9]{4}-[0-9]{2}$'},
    status:{type:'string',enum:['due','upcoming','missing','imported']},decisionId,compareTo:decisionId,
    recordKey:{type:'string',minLength:1,maxLength:200}},additionalProperties:false},
  outputSchema:{type:'object'},untrusted:true,
  async classify(args,ctx) {
    permit(ctx.person)
    if (args.recordKey && Object.keys(args).length!==1) throw new ToolRefusal('invalid_arguments','Supply recordKey alone.')
    if (args.from || args.to) {
      const months = Number(String(args.to).slice(0,4))*12+Number(String(args.to).slice(5))-Number(String(args.from).slice(0,4))*12-Number(String(args.from).slice(5))
      if (Object.keys(args).length!==2 || !(months>=0 && months<24)) throw new ToolRefusal('invalid_arguments','Supply from and to alone, YYYY-MM, covering up to 24 months.')
      return facts((await lookBack(ctx.db,String(args.from),String(args.to))).months.length)
    }
    if (Boolean(args.asOf || args.decisionId) !== String(args.cursor).startsWith('reviews'))
      throw new ToolRefusal('invalid_arguments','Start a dated or detail query with cursor "reviews". Follow only its nextCursor.')
    if (args.decisionId || args.compareTo) {
      if (!args.decisionId || args.cursor!=='reviews' || args.asOf || args.status || args.decisionId===args.compareTo)
        throw new ToolRefusal('invalid_arguments','Supply decisionId and optionally a different compareTo ID with cursor reviews.')
      return facts(await detailMeasure(ctx.db,args.decisionId as string,args.compareTo as string | undefined))
    }
    if (args.status && !args.asOf) throw new ToolRefusal('invalid_arguments','Supply asOf with status.')
    if (typeof args.asOf==='string' && (!/^\d{4}-\d\d-\d\d$/.test(args.asOf) || !Number.isFinite(Date.parse(args.asOf)) ||
        new Date(args.asOf).toISOString().slice(0,10)!==args.asOf))
      throw new ToolRefusal('invalid_arguments','Use a valid YYYY-MM-DD date.')
    const cursor = position(args.cursor)
    if (cursor && !await ctx.db.prepare('SELECT 1 FROM trivet_decisions WHERE id=?').bind(cursor).first())
      throw new ToolRefusal('invalid_arguments','Unknown decision cursor. Start again without cursor.')
    if (typeof args.asOf==='string') return facts((await revisitPage(ctx.db,args.asOf,args.status as string | undefined,cursor)).decisions.length)
    return facts(args.recordKey ? 1 : (await decisionPage(ctx.db,cursor)).decisions.length)
  },
  async run(args,ctx) {
    permit(ctx.person)
    if (typeof args.from==='string') {
      const saved = await lookBack(ctx.db,args.from,String(args.to))
      // A sum of some of the months would look like a sum of all.
      return {result:{...saved,...(saved.complete ? {byAd:byAd(saved.months)} : {}),url:`${ctx.origin}/app?ads&from=${args.from}&to=${args.to}`}}
    }
    if (typeof args.decisionId==='string') return {result:await revisitDetail(ctx.db,args.decisionId,args.compareTo as string | undefined)}
    if (typeof args.asOf==='string') return {result:await revisitPage(ctx.db,args.asOf,args.status as string | undefined,position(args.cursor))}
    if (typeof args.recordKey === 'string') {
      const id = await agentDecisionId(ctx.person.id,ctx.agent.id,args.recordKey)
      const found = await ctx.db.prepare('SELECT id FROM trivet_decisions WHERE id=? AND actor_id=?')
        .bind(id,ctx.person.id).first<{id:string}>()
      return {result:found ? {committed:true,id,url:ctx.origin+'/app?id='+id} : {committed:false}}
    }
    return {result:await decisionPage(ctx.db,position(args.cursor))}
  },
})
const snapshot = defineTool({
  name:'trivet.workspace.snapshot',title:'Check decision history',description:'Count stored comparisons without reading sales data.',
  scope:'decisions:read',readOnly:true,classes:['standard'],clauses:['ADS-AGENT-001'],
  inputSchema:{type:'object',properties:{},additionalProperties:false},outputSchema:{type:'object'},
  classify(_args,ctx) { permit(ctx.person); return [{class:'standard',facts:{measure:1}}] },
  async run(_args,ctx) {
    permit(ctx.person)
    return {result:await ctx.db.prepare('SELECT COUNT(*) AS comparisons FROM trivet_decisions').first()}
  },
})
const planning = defineTool({
  name:'trivet.operations.plan',title:'Prepare a campaign operation',
  description:'Preview a private budget with job budget and {"op":"propose","proposal":{...}} as JSON, evaluate observations or reconcile receipts. Transfer import and restore require trivet.transfer.ingest. Supply a job name and its JSON document from docs/<job>.md. Does not apply changes or contact providers.',
  scope:'planning:read',readOnly:true,classes:['sensitive'],
  clauses:['ADS-BUDGET-001','ADS-CHANGE-001','ADS-CREATIVE-001','ADS-RECOVER-001','ADS-SIGNAL-001','ADS-TRANSFER-001','ADS-AGENT-001'],
  inputSchema:{type:'object',properties:{job:{type:'string',enum:jobNames},input},required:['job','input'],additionalProperties:false},
  outputSchema:{type:'object'},untrusted:true,
  classify(args,ctx) {
    permit(ctx.person)
    return facts(new TextEncoder().encode(String(args.input)).byteLength)
  },
  async run(args,ctx) {
    permit(ctx.person)
    try { return {result:await plan(String(args.job),String(args.input))} }
    catch (error) { throw invalid(error,'input') }
  },
})
const transfer = defineTool({
  name:'trivet.transfer.ingest',title:'Import campaign evidence or restore a handover',
  description:'Pass the import or restore document from docs/transfer.md as JSON in input. Returns caller-held state. No installation or provider changes.',
  scope:'transfer:import',readOnly:true,classes:['sensitive'],clauses:['ADS-TRANSFER-001','ADS-AGENT-001'],
  inputSchema:{type:'object',properties:{input},required:['input'],additionalProperties:false},
  outputSchema:{type:'object'},untrusted:true,
  classify(args,ctx) { permit(ctx.person); return facts(new TextEncoder().encode(String(args.input)).byteLength) },
  async run(args,ctx) {
    permit(ctx.person)
    try { return {result:await ingest(String(args.input))} }
    catch (error) { throw invalid(error,'input') }
  },
})
function trust(env: Bindings): Trust | null {
  const trust = businessTrust(env)
  if (!trust && (env.RER_OWNER_CLAIM_ISSUER || env.RER_OWNER_CLAIM_INSTALLATION_ID || env.RER_OWNER_CLAIM_PUBLIC_KEYS || env.RER_OWNER_CLAIM_APP_ORIGIN))
    throw Error('Incomplete trust configuration')
  return trust
}

// What a key opens that the owner makes for an agent of their own on /agents/keys. Left out on purpose: decisions:write
// deletes a customer's records without a yes, and every google: scope needs a live consent from a linked Business.
const ownKeys = {
  look:['campaigns:read','budgets:read','decisions:read','planning:read','events:read'],
  work:['campaigns:write','budgets:write','transfer:import'],
}

export function agentDoor(env: Bindings, extra: ToolDefinition[] = [], request?: Request) {
  const db = env.DB
  const linked = trust(env)
  const people = operatorAuthPeople({db, session:request => operatorAuth(env).getSession(request),
    // Linked to a Business, a yes needs a session that shows the person. Its owner gets one by opening Trivet from there.
    ...(linked ? {provesPerson:(request:Request) => operatorAuth(env).provesPerson!(request)} : {}),
    // A key for the owner's own agent outlives the session that makes it. Where no mail reaches the owner nothing more is asked.
    provenNow:request => operatorAuth(env).provenWhereMailReaches!(request)})
  // Only these tools require permit(). The door's events tool checks each event separately.
  const nativeTools = [snapshot,monthly(false),monthly(true),historyPreview,historyImport,historyExport,list,...personTools(env.SESSION_SECRET),planning,transfer,budgetSave,budgetRead,...campaignTools(env,
      ctx=>checkGoogleReader(options,request,ctx,'campaigns:read')),
    resultsTool(env,ctx=>checkGoogleReader(options,request,ctx,'campaigns:read','trivet.results.read')),
    ...googlePauseTools(env,ctx=>checkGoogleReader(options,request,ctx)),
    googleInventory(env,ctx=>checkGoogleReader(options,request,ctx,'google:inventory'))]
  const options: AgentDoorOptions = {
    seed:'trivet',name:branding.name,specialist:'paid advertising',db,origin:env.AUTH_ORIGIN,trust:linked,people,ownKeys,imports:{setting:env.RER_IMPORT_DOOR},
    instructions:'For which advert or letter to keep, or what a buyer cost, start with trivet.results.read (campaigns:read) and no arguments. It returns one line each with spend, visits, requests, paid orders, money back and the cost of one buyer. Read its gaps and unknownSource first. Check authorised records and distinguish unknown ad use from confirmed inactivity. Before history exists, use trivet.operations.plan with planning:read to propose a budget, including zero new spend. Save privately with trivet.budget.save and verify by ID with trivet.budget.read. Buy ads with trivet.campaign.apply (campaigns:write): create a campaign with a hard cap, audience and creative at the connected ad network, change, pause, resume or stop it; follow current company policy for each action, including new money. Never repeat a purchase to recover a reply. Find locally pending operations with trivet.campaign.read and cursor "pending". For a known purchase key use createKey alone as the original agent and sponsor. Read the local id alone twice to reconcile. Verify the broker and keep unresolved exposure reserved. Follow nextCursor as cursor for campaign, spend and decision pages. With decisions:read use trivet.decision.list with cursor "reviews" and asOf for review dates and decisionId for saved changes. Read campaigns back and spend by utm source and campaign over a [from,to) UTC window with trivet.campaign.read (campaigns:read). Before new money, add results from your own inquiry records to that read to see what each paid source has cost and brought back so far. You decide what to do with it: record keep, change, pause or stop with trivet.campaign.decide (campaigns:write), carry it out with trivet.campaign.apply and read the id back. Find Google campaign IDs with trivet.campaign.google_inventory (google:inventory), account and inclusive completed local dates from and through. Check coverage and freshness. Google Ads requires eligible OAuth projects. Reporting grants never authorise pause. See docs/google-connection.md. For direct Google Ads pause use trivet.campaign.google_state (google:inspect), then trivet.campaign.google_pause (google:pause) with the exact account and campaignId, then google_state again. Never resend on uncertainty. For provisional Google Ads spend through yesterday locally use only account and currentMonth=true. Check gaps and spendRevision on reread. For closed Google Ads months use account and month. Add daily=true to reconcile observed local days. Pass the returned comparison fields with first-party sales evidence to trivet.decision.compare. Check comparisonReasons if unavailable. To move a company in from an agency, a spreadsheet or another tool, follow docs/move-in.md: trivet.history.preview (decisions:read), then trivet.history.import (decisions:write) for up to 24 past months at once, then trivet.budget.save with outside for money already spent or promised this month. Look back with trivet.decision.list from and to. Take saved months and decisions out as files with trivet.history.export. Orders or sign-ups that an ad platform counts for itself, and any cost made from them, are what it credits to its ads: never tell the owner that the ads caused or added them. Honour Pause and report exact refusals. For a first paid campaign follow docs/first-campaign.md from the one yes to what it cost and brought. Guide: docs/campaigns.md.',
    tools:[...nativeTools,...extra],
    filterTools({person},names) {
      return canUseTrivet(person) ? names : names.filter(name=>!nativeTools.some(tool=>tool.name===name))
    },
    resources:[budgetResource,{
      uriTemplate:'trivet://decision/{id}',scope:'decisions:read',name:'Monthly decision',classes:['sensitive'],
      classify(record,ctx) {
        permit(ctx.person)
        const decision = record.json as {report:{evidence:{matches:unknown[]}}}
        return facts(1+decision.report.evidence.matches.length)
      },
      async read(uri,ctx) {
        permit(ctx.person)
        const found = await load(db,uri.split('/').at(-1)!)
        return found ? {json:{...found.decision,unlinked:unlinked(found.decision.report)},untrusted:true} : null
      },
    }],
    prompts:[{name:'weekly_review',description:'Review late sales and unmatched spend',clauses,messages:() => [
      {role:'user',content:{type:'text',text:'Use trivet.decision.list with cursor "reviews" and asOf and follow nextCursor. Verify the echoed date and status. Check due and missing reviews. Read each decisionId with cursor "reviews" and compare saved evidence by campaign ID. Explain uncertainty and unresolved amounts. Do not choose an action or spend.'}},
    ]}],
    installer:{
      keys:env.RER_AGENT_INSTALLER_KEYS ? JSON.parse(env.RER_AGENT_INSTALLER_KEYS) : null,
      async sponsor() {
        const row=await db.prepare("SELECT id FROM oa_operators WHERE role='owner' AND status='active' ORDER BY created_at,id LIMIT 1").first<{id:string}>()
        return row ? people.person(row.id) : null
      },
      jobs:[{id:'reconciliation',title:'Reconcile historical advertising',scopes:['decisions:read','decisions:write','planning:read','transfer:import']},
        {id:'campaigns',title:'Buy and run paid campaigns',scopes:['campaigns:read','campaigns:write','budgets:read','budgets:write','planning:read','decisions:read']}],
    },
  }
  return createAgentDoor(options)
}
