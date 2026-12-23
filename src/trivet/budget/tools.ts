import { defineTool, type ResourceDefinition, type ToolContext } from '../../modules/agent-door/index.ts'
import { money, quote } from '../adbuy/review.ts'
import { invalid, permit } from '../authority.ts'
import { draftId, latestDrafts, loadDraft, saveDraft } from './drafts.ts'
import { proposal, proposedAmount } from './proposal.ts'

const id = {type:'string',pattern:'^[a-f0-9]{64}$'}
const schema = {
  type:'object',additionalProperties:false,required:['month','newSpendMicros','rationale'],
  properties:{
    month:{type:'string',pattern:'^[0-9]{4}-[0-9]{2}$'},
    newSpendMicros:{type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER},
    currency:{type:'string',pattern:'^[A-Z]{3}$'},
    rationale:{type:'string',minLength:1,maxLength:4000},
    revisit:{type:'string',format:'date'},
    outside:{type:'object',additionalProperties:false,required:['source','through','spentMicros','promisedMicros'],
      description:'Money for this month that Trivet does not control: spent through a day, promised for the rest, and the company limit for the month if there is one. Needs currency.',
      properties:{source:{type:'string',minLength:1,maxLength:200},through:{type:'string',format:'date'},spentMicros:{type:'integer',minimum:0},
        promisedMicros:{type:'integer',minimum:0},limitMicros:{type:'integer',minimum:0}}},
  },
}
const facts = [{class:'sensitive' as const,facts:{kind:'budget',measure:1}}]
const shared = {
  classes:['sensitive' as const], clauses:['ADS-BUDGET-001','ADS-AGENT-001'],
  outputSchema:{type:'object'},untrusted:true,
}
function checked(args: Record<string,unknown>, ctx: ToolContext) {
  permit(ctx.person)
  try { return proposal(args.proposal) }
  catch (error) { throw invalid(error,'proposal') }
}

export const budgetSave = defineTool({
  ...shared, name:'trivet.budget.save',scope:'budgets:write',readOnly:false,title:'Save a private budget proposal',
  description:'Propose new spend in millionths for YYYY-MM. Zero needs no currency. Include a rationale and optional revisit date. When an agency or another tool already spent or promised money this month, add it as outside. trivet.campaign.read then shows what is left of the limit. Omit previousId for a new draft or supply the latest ID to revise. No ad account, approval or spend is created.',
  inputSchema:{type:'object',properties:{proposal:schema,previousId:id},required:['proposal'],additionalProperties:false},
  classify(args,ctx) { checked(args,ctx); return facts },
  async summary(args,ctx) {
    const p = checked(args,ctx)
    const {outside} = p, cost = (micros: number) => money(micros,p.currency!)
    // A revision is a complete replacement. What it leaves out is gone from the month, so the page has to say so.
    const before = typeof args.previousId === 'string' ? (await loadDraft(ctx.db,args.previousId))?.proposal : undefined
    const old = before?.outside, limit = old?.limitMicros, moved = before?.currency !== p.currency
    const was = (micros: number) => money(micros,before!.currency!)
    const other = old && (!outside || moved || old.spentMicros !== outside.spentMicros || old.promisedMicros !== outside.promisedMicros)
    return {target:{name:'Private budget for '+p.month},items:[proposedAmount(p),
      ...(outside ? ['Records money spent or promised outside Trivet','Outside source: '+quote(outside.source),
        `Spent outside through ${outside.through}: ${cost(outside.spentMicros)}`,'Promised outside: '+cost(outside.promisedMicros),
        'Company limit for the month: '+(outside.limitMicros === undefined ? 'not set' : cost(outside.limitMicros))] : []),
      'Rationale: '+quote(p.rationale),'Revisit: '+(p.revisit ?? 'not set'),
      ...(typeof args.previousId === 'string' ? ['Replaces draft '+args.previousId+(before ? ', which proposed: '+proposedAmount(before) : '')] : []),
      ...(other ? [`${outside ? 'Replaces' : 'Removes'} the money recorded outside Trivet: ${was(old.spentMicros)} spent, ${was(old.promisedMicros)} promised`] : []),
      ...(limit !== undefined && (moved || outside?.limitMicros !== limit) ? [`${outside?.limitMicros === undefined ? 'Removes' : 'Changes'} the company limit for the month of ${was(limit)}`] : []),'Draft only. No spending authority.']}
  },
  async run(args,ctx) {
    const saved = await saveDraft(ctx,checked(args,ctx),typeof args.previousId === 'string' ? args.previousId : null)
    return {result:saved,resources:[{uri:'trivet://budget/'+saved.id,name:'Budget proposal'}]}
  },
})

export const budgetRead = defineTool({
  ...shared,name:'trivet.budget.read',scope:'budgets:read',readOnly:true,title:'Read a private budget proposal',
  description:'Read a saved revision by id or check this agent’s original saveKey after an interrupted call. With no arguments it returns the latest version of each budget, up to 50, newest first. previousId leads to the version before.',
  inputSchema:{type:'object',properties:{id,saveKey:{type:'string',minLength:1,maxLength:200}},
    oneOf:[{required:['id']},{required:['saveKey']},{maxProperties:0}],additionalProperties:false},
  async classify(args,ctx) {
    permit(ctx.person)
    return Object.keys(args).length ? facts : [{class:'sensitive' as const,facts:{kind:'budget',measure:Math.max(1,(await latestDrafts(ctx.db)).drafts.length)}}]
  },
  async run(args,ctx) {
    permit(ctx.person)
    if (!Object.keys(args).length) return {result:await latestDrafts(ctx.db)}
    const id = typeof args.id === 'string' ? args.id : await draftId(ctx,String(args.saveKey))
    const found = await loadDraft(ctx.db,id)
    return {result:found ? {committed:true,...found} : {committed:false}}
  },
})

export const budgetResource: ResourceDefinition = {
  uriTemplate:'trivet://budget/{id}',scope:'budgets:read',name:'Budget proposal',classes:['sensitive'],
  classify(_record,ctx) { permit(ctx.person); return facts },
  async read(uri,ctx) {
    permit(ctx.person)
    const draft = await loadDraft(ctx.db,uri.split('/').at(-1)!)
    return draft ? {json:draft,untrusted:true} : null
  },
}
