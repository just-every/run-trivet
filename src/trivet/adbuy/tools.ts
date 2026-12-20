import { googleMonth } from './google.ts'
import { defineTool, ToolRefusal, type ToolContext, type ClassAndFacts } from '../../modules/agent-door/index.ts'
import { canonical } from '../../modules/agent-door/policy/document.ts'
import type { Bindings } from '../../auth.server'
import { campaignAuthority, permit } from '../authority.ts'
import { NetworkFailure, type AdNetwork, type CampaignSpec, type DesiredStatus, type NetworkCampaign } from './network.ts'
import { adNetwork } from './providers.ts'
import { campaignSchema, changeSchema, changed, decimal, FieldError, minorUnits, newCampaign } from './spec.ts'
import { spendWindow } from './spend.ts'
import { beginChange, failChange, deleteCampaign, hash, insertCampaign, listCampaigns, loadCampaign, markPending, newer, observationIssue, flagObservation, observe, view, type Campaign, type PendingChange } from './store.ts'

const ops = ['create', 'change', 'pause', 'resume', 'stop'] as const
type Op = typeof ops[number]
const statuses = {pause: 'paused', resume: 'active', stop: 'stopped'} as const
const id = {type: 'string', pattern: '^[a-f0-9]{64}$'}
const date = {type: 'string', format: 'date'}
const clauses = ['ADS-CHANGE-001', 'ADS-AGENT-001']

type Intent =
  | {op: 'create'; network: AdNetwork; key: string; spec: CampaignSpec; launch: boolean}
  | {op: 'change'; network: AdNetwork; row: Campaign; set: Partial<CampaignSpec>; next: CampaignSpec}
  | {op: 'pause' | 'resume' | 'stop'; network: AdNetwork; row: Campaign}

function connected(env: Bindings) {
  const network = adNetwork(env)
  if (network.missing.length) throw new ToolRefusal('network_not_connected',
    `No ad network is connected, so nothing was sent. The owner must supply: ${network.missing.join('; ')}.`,
    {needs: network.missing, next: 'Ask the owner for exactly these, with docs/campaigns.md, and carry on with other work.'})
  return network
}

function argument(error: unknown, prefix = ''): never {
  if (error instanceof FieldError) throw new ToolRefusal('invalid_arguments', error.message, {field: prefix + error.field})
  throw error
}

async function campaign(ctx: ToolContext, value: unknown) {
  if (typeof value !== 'string') throw new ToolRefusal('invalid_arguments', 'This operation needs the campaign id.', {field: 'id'})
  const row = await loadCampaign(ctx.db, value)
  if (!row) throw new ToolRefusal('unknown_campaign', 'No Trivet campaign has this id.', {next: 'List campaigns with trivet.campaign.read and no arguments.'})
  return row
}

async function intent(env: Bindings, args: Record<string, unknown>, ctx: ToolContext): Promise<Intent> {
  permit(ctx.person)
  const op = args.op as Op
  const network = connected(env)
  if (op === 'create') {
    if (!args.campaign) throw new ToolRefusal('invalid_arguments', 'create needs campaign.', {field: 'campaign'})
    try { return {op, network, launch: args.launch === true, ...newCampaign(args.campaign as Record<string, unknown>, network.source)} }
    catch (error) { argument(error, 'campaign.') }
  }
  const row = await campaign(ctx, args.id)
  if (row.network !== network.name || row.source !== network.source)
    throw new ToolRefusal('network_mismatch','This campaign belongs to a different network connection.')
  if (row.pending === 'stop' && op !== 'stop') throw new ToolRefusal('campaign_unconfirmed','Read the pending Stop back before another action.')
  if (row.status === 'stopped' && op !== 'stop') throw new ToolRefusal('campaign_stopped', 'This campaign is stopped for good; nothing was sent.', {next: 'Create a new campaign.'})
  if (op !== 'change') return {op, network, row}
  if (!args.set) throw new ToolRefusal('invalid_arguments', 'change needs set.', {field: 'set'})
  if (args.revision !== row.revision) throw new ToolRefusal('revision_conflict', `The campaign is at revision ${row.revision}; nothing was sent.`,
    {current_revision: row.revision, next: 'Read the campaign with trivet.campaign.read, then resend with its revision.'})
  if ((row.pending === 'change' || row.observed?.pendingChange) && !row.observed?.patchId) throw new ToolRefusal('campaign_unconfirmed',
    'A previous change is still unconfirmed; nothing was sent.', {next: 'Read the campaign with trivet.campaign.read {id} to reconcile it first.'})
  try { return {op, network, row, ...changed(row.spec, args.set as Record<string, unknown>, network.source, row.key)} }
  catch (error) { argument(error, 'set.') }
}

function classes(i: Intent): ClassAndFacts[] {
  const money = (amount: number, currency: string): ClassAndFacts =>
    ({class: 'money', facts: {measure: minorUnits(amount, currency), currency, counterparty: 'known'}})
  const publicFacing: ClassAndFacts = {class: 'external', facts: {measure: 1, counterparty: 'public'}}
  if (i.op === 'create') return [money(i.spec.capMicros, i.spec.currency), publicFacing]
  if (i.op === 'resume') return [{class: 'live', facts: {measure: 1, service: i.network.name}}]
  if (i.op !== 'change') return [{class: 'standard', facts: {measure: 1}}]
  const found: ClassAndFacts[] = []
  if (i.next.capMicros > i.row.spec.capMicros) found.push(money(i.next.capMicros - i.row.spec.capMicros, i.next.currency))
  if (i.set.name !== undefined || i.set.audience || i.set.creative) found.push(publicFacing)
  return found.length ? found : [{class: 'standard', facts: {measure: 1}}]
}

function summary(i: Intent) {
  const spec = i.op === 'create' ? i.spec : i.op === 'change' ? i.next : i.row.spec
  const money = (micros: number) => spec.currency + ' ' + decimal(micros, spec.currency)
  const items = i.op === 'create'
    ? [`Hard cap ${money(spec.capMicros)}, daily budget ${money(spec.dailyBudgetMicros)}`, `Audience ${spec.audience.locations.join(', ')}`,
      `Ad: ${spec.creative.headline}`, `Lands on ${spec.creative.destination}`, i.launch ? 'Starts delivery once approved' : 'Created paused']
    : i.op === 'change' ? Object.keys(i.set).map(field => field === 'capMicros' ? `Hard cap ${money(i.row.spec.capMicros)} → ${money(spec.capMicros)}`
      : field === 'dailyBudgetMicros' ? `Daily budget ${money(i.row.spec.dailyBudgetMicros)} → ${money(spec.dailyBudgetMicros)}` : `Change ${field}`)
    : [`${i.op[0].toUpperCase() + i.op.slice(1)} at ${i.network.name}`]
  return {target: {name: spec.name}, payee: i.network.name, items,
    ...(i.op === 'create' || (i.op === 'change' && i.next.capMicros > i.row.spec.capMicros)
      ? {amount: {value: Number(decimal(i.op === 'create' ? spec.capMicros : spec.capMicros - i.row.spec.capMicros, spec.currency)), currency: spec.currency}} : {})}
}

function confirms(change: PendingChange, found: NetworkCampaign) {
  return newer(found.version, change.expectedVersion) &&
    (Object.keys(change.set) as (keyof CampaignSpec)[]).every(field => canonical(found[field]) === canonical(change.set[field]))
}

type WriteIntent = {spec?: CampaignSpec; status?: DesiredStatus; patchId?: string; change?: PendingChange}

async function acknowledge(ctx: ToolContext, id: string, found: NetworkCampaign, intended: WriteIntent) {
  const latest = await campaign(ctx, id)
  const prior = latest.observed
  // A read may already have settled this exact PATCH or create. A late
  // status reply cannot supersede a pending or confirmed Stop.
  if (intended.patchId && prior?.patchId !== intended.patchId) return latest
  if (intended.status && (latest.status === 'stopped' || (latest.pending === 'stop' && intended.status !== 'stopped'))) return latest
  if (!intended.status && !intended.patchId && latest.networkId) return latest

  // A later Stop can already include the PATCH. Commit its requested fields
  // against that evidence without replacing the later observation.
  const retained = intended.change && prior && !prior.uncertainty && confirms(intended.change, prior) &&
    newer(prior.version, found.version)
  const snapshot = retained ? prior : found
  const issue = observationIssue(latest, snapshot)
  if (issue) throw new NetworkFailure('unavailable', 'Unconfirmed campaign answer: ' + issue)
  const pending = intended.patchId && latest.pending !== 'change' ? latest.pending : null
  const saved = await observe(ctx.db, latest, snapshot, retained ? latest.observedAt! : new Date(ctx.now()).toISOString(),
    {spec: intended.spec, status: intended.status, pending})
  if (!saved) throw new NetworkFailure('unavailable','The campaign moved during confirmation.')
  return saved
}

/** Run one network write, recording the answer. An unusable answer leaves the outcome pending. */
async function write(ctx: ToolContext, admitted: string, row: Pick<Campaign, 'id' | 'observed' | 'networkId'>, op: string, send: () => Promise<NetworkCampaign>,
  intended: WriteIntent) {
  const at = new Date(ctx.now()).toISOString()
  try {
    // Preflight and local reservation can outlive admission. Release only
    // reservations known to be unsent.
    if (await campaignAuthority(ctx) !== admitted) {
      if (intended.patchId) await failChange(ctx.db,row.id,intended.patchId,true)
      if (op === 'create') await deleteCampaign(ctx.db,row.id)
      throw new ToolRefusal('authority_changed','Authority changed before dispatch. Nothing was sent. Read back before retrying.')
    }
    const observed = await send()
    if (row.networkId && observed.id !== row.networkId)
      throw new NetworkFailure('unavailable','The network answered for a different campaign.')
    if (intended.change && (observed.currency !== intended.spec?.currency || !confirms(intended.change, observed)))
      throw new NetworkFailure('unavailable','The answer did not confirm the requested change.')
    if (intended.status && observed.status !== intended.status && !(intended.status === 'active' && observed.status === 'in_review'))
      throw new NetworkFailure('unavailable','The answer did not confirm the requested status.')
    const saved = await acknowledge(ctx, row.id, observed, intended)
    return {state: 'applied', providerWrites: 1, campaign: view(saved)}
  } catch (error) {
    if (!(error instanceof NetworkFailure)) throw error
    if (intended.patchId) await failChange(ctx.db, row.id, intended.patchId, error.kind === 'refused')
    if (error.kind === 'unavailable') {
      if (!intended.patchId) await markPending(ctx.db, row.id, op, at, {
        beforeStatusVersion: intended.status && row.observed?.version,
      })
      return {state: 'unknown', providerWrites: 1, detail: error.message, campaign: view((await loadCampaign(ctx.db, row.id))!),
        next: 'Read the campaign with trivet.campaign.read {id} before any other change; the read reconciles it with the network.'}
    }
    if (op === 'create') await deleteCampaign(ctx.db, row.id)
    throw new ToolRefusal('network_refused', `The ad network refused this ${op}; nothing changed. It said: ${error.message}`,
      {...(error.details.code ? {network_code: error.details.code} : {}), ...(error.details.field ? {field: error.details.field} : {})})
  }
}

async function apply(i: Intent, ctx: ToolContext) {
  if (!ctx.idempotencyKey) throw new ToolRefusal('idempotency_key_required', 'A campaign write needs an idempotency_key.')
  const admitted = await campaignAuthority(ctx)
  if (!admitted) throw new ToolRefusal('authority_changed','Campaign authority is no longer current.')
  const requestId = await hash('trivet.campaign.apply', ctx.person.id, ctx.agent.id, ctx.idempotencyKey)
  if (i.op === 'create') {
    const existing = await loadCampaign(ctx.db, requestId)
    if (existing?.networkId) return {state: 'applied', providerWrites: 0, campaign: view(existing)}
    const inserted = await insertCampaign(ctx, {id: requestId, network: i.network.name, source: i.network.source, key: i.key, spec: i.spec,
      status: i.launch ? 'active' : 'paused'})
    if (!inserted) throw new ToolRefusal('campaign_unconfirmed','This create already exists. Read it before another request.',{id:requestId})
    return write(ctx, admitted, {id: requestId, observed: null, networkId: null}, 'create', () => i.network.create(requestId, i.spec, i.launch ? 'active' : 'paused'), {})
  }
  const {row, network} = i
  if (!row.networkId) throw new ToolRefusal('campaign_unconfirmed', 'The network has not confirmed this campaign yet; nothing was sent.',
    {next: 'Read the campaign with trivet.campaign.read {id} to reconcile it first.'})
  if (i.op === 'change' || i.op === 'resume') {
    const current = await network.read(row.networkId).catch(error => { throw unavailable(error) })
    if (await campaignAuthority(ctx) !== admitted) throw new ToolRefusal('authority_changed','Authority changed during preflight.')
    const issue = observationIssue(row, current)
    if (issue) {
      await flagObservation(ctx.db, row, issue)
      throw new ToolRefusal('campaign_unconfirmed', 'Reconcile the broker observation before dispatch.', {reason: issue})
    }
    const overlapping = i.op === 'change' && row.pending === 'change' && row.observed?.patchId
    const confirmed = overlapping ? readback(row, current) : {pending: row.pending}
    const base = await observe(ctx.db, row, current, new Date(ctx.now()).toISOString(), confirmed)
    // A live-authorised resume may overlap a reduction already evidenced at
    // the broker. Leave its reservation for explicit readback.
    const matched = i.op === 'resume' && base?.pending === 'change' && base.observed?.pendingChange &&
      confirms(base.observed.pendingChange, current)
    if (!base || current.status === 'stopped' || (base.pending && !matched))
      throw new ToolRefusal('campaign_unconfirmed','Read back and reconcile campaign state before another change or resume.')
    if (i.op !== 'change') {
      if (current.capMicros > base.spec.capMicros)
        throw new ToolRefusal('campaign_unconfirmed','Reconcile the higher network cap before resuming.')
      if (current.spentMicros >= current.capMicros) throw new ToolRefusal('cap_reached',
        `The campaign has spent its hard cap of ${base.spec.currency} ${decimal(current.capMicros, base.spec.currency)}; nothing was sent.`,
        {next: 'Keep paused unless authorised to raise capMicros under company policy. Verify the change before resuming.'})
      return write(ctx, admitted, base, 'resume', () => network.setStatus(row.networkId!, requestId, 'active'), {status:'active'})
    }
    // Neither an overlapping reduction nor a lower broker cap can enlarge
    // the amount authorised when this request was classified.
    const authorised = Math.max(0, i.next.capMicros - row.spec.capMicros)
    if (i.set.capMicros !== undefined && i.set.capMicros - Math.min(base.spec.capMicros,current.capMicros) > authorised)
      throw new ToolRefusal('revision_conflict','Reconcile the lower limit before requesting an increase.')
    let next = i.next
    if (overlapping) {
      try { next = changed(base.spec, i.set, network.source, row.key).next }
      catch (error) { argument(error, 'set.') }
    }
    if (next.capMicros < current.spentMicros) throw new ToolRefusal('cap_below_spend',
      `The campaign has spent ${next.currency} ${decimal(current.spentMicros, next.currency)}, more than the new cap; nothing was sent.`, {field: 'set.capMicros'})
    const change = {expectedVersion: current.version, set: i.set}
    if (!await beginChange(ctx.db, base, requestId, change))
      throw new ToolRefusal('revision_conflict', 'The campaign changed. Read it again before retrying.')
    return write(ctx, admitted, base, 'change', () => network.update(row.networkId!, requestId, current.version, i.set),
      {spec: next, patchId: requestId, change})
  }
  const status = statuses[i.op]
  return write(ctx, admitted, row, i.op, () => network.setStatus(row.networkId!, requestId, status), {status})
}

function unavailable(error: unknown) {
  if (!(error instanceof NetworkFailure)) return error
  return new ToolRefusal(error.kind === 'refused' ? 'network_refused' : 'network_unavailable',
    `Reading the campaign at the ad network failed, so nothing was sent: ${error.message}`, {next: 'Try again later; nothing changed.'})
}

const day = /^\d{4}-\d{2}-\d{2}$/
function windowOf(args: Record<string, unknown>) {
  const {from, to} = args as {from?: string; to?: string}
  if (from === undefined && to === undefined) return null
  if (!from || !to) throw new ToolRefusal('invalid_arguments', 'A spend read needs both from and to.', {field: from ? 'to' : 'from'})
  for (const [field, value] of [['from', from], ['to', to]]) if (!day.test(value) || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value)
    throw new ToolRefusal('invalid_arguments', `${field} must be a real UTC date, YYYY-MM-DD.`, {field})
  const days = (Date.parse(to) - Date.parse(from)) / 864e5
  if (days < 1 || days > 366) throw new ToolRefusal('invalid_arguments', 'to must be 1 to 366 days after from; the window is [from,to).', {field: 'to'})
  return {from, to}
}

function readback(row: Campaign, found: NetworkCampaign) {
  const op = row.pending
  if (op === 'change') {
    const change = row.observed?.pendingChange
    if (!change || found.currency !== row.spec.currency || !confirms(change,found)) return {pending: op}
    // Commit only the requested fields. Independent network edits remain drift.
    return {spec: {...row.spec, ...change.set}}
  }
  if (op !== 'pause' && op !== 'resume' && op !== 'stop') return {}
  const status = statuses[op]
  const baseline = row.observed?.beforeStatusVersion ?? row.observed?.version
  if (found.status !== status || !baseline || !newer(found.version, baseline)) return {pending: op}
  return {status}
}

async function reconcile(network: AdNetwork, row: Campaign, ctx: ToolContext, admitted: string) {
  const failed = (reason: string, detail: string, cached = row) => ({
    read:'read_failed', reasons:[reason], detail, resolved:null, campaign:view(cached,reason),
  })
  if (network.missing.length) return {read: 'no_source', reasons: ['network_not_connected'], needs: network.missing, campaign: view(row,'network_not_connected')}
  if (row.network !== network.name || row.source !== network.source)
    return failed('network_mismatch','This campaign belongs to a different network connection.')
  try {
    const found = row.networkId ? await network.read(row.networkId) : await network.find(row.id)
    if (!found) return failed('campaign_unconfirmed','No match yet. Keep the original create key and reconcile with the broker before retrying.')
    if (await campaignAuthority(ctx) !== admitted) throw new ToolRefusal('authority_changed','Authority changed during the campaign read.')
    const latest = await campaign(ctx, row.id)
    if (latest.revision !== row.revision || latest.pending !== row.pending)
      return failed('campaign_changed','The campaign moved during readback. Read it again.',latest)
    const issue = observationIssue(latest, found)
    if (issue) {
      await flagObservation(ctx.db, latest, issue)
      return failed(issue,'The broker reply conflicts with retained evidence. Check the broker and read again.',latest)
    }
    const intent = readback(latest, found)
    const saved = await observe(ctx.db, latest, found, new Date(ctx.now()).toISOString(), intent)
    if (!saved) return failed('campaign_changed','The campaign moved during readback. Read it again.',await campaign(ctx,row.id))
    return {read: saved.pending ? 'partial' : 'complete', ...(saved.pending ? {reasons:['campaign_unconfirmed']} : {}),
      resolved: intent.pending ? null : latest.pending, campaign: view(saved)}
  } catch (error) {
    if (!(error instanceof NetworkFailure)) throw error
    return failed('network_' + error.kind,error.message)
  }
}

export function campaignTools(env: Bindings) {
  const apply_ = defineTool({
    name: 'trivet.campaign.apply', title: 'Buy, change, pause or stop a paid campaign',
    description: 'Create a campaign at the connected ad network with budget, hard lifetime cap, audience and creative (op create; launch true starts delivery), '
      + 'change it (op change with id, revision and set), or pause, resume or stop it (op with id). Money in millionths. New money (create, or a higher capMicros) '
      + 'is classed money. Company policy governs every action, including standard pause and stop. Needs an idempotency_key. docs/campaigns.md.',
    scope: 'campaigns:write', readOnly: false, classes: ['money', 'external', 'live', 'standard'], clauses,
    inputSchema: {type: 'object', additionalProperties: false, required: ['op'], properties: {
      op: {type: 'string', enum: [...ops]}, campaign: campaignSchema, launch: {type: 'boolean'},
      id, revision: {type: 'integer', minimum: 1}, set: changeSchema,
    }},
    outputSchema: {type: 'object'}, untrusted: true,
    async classify(args, ctx, completed) {
      // A completed call only collects its receipt, even after a later Stop or revision.
      if (completed && args.op !== 'create') {
        permit(ctx.person)
        connected(env)
        await campaign(ctx, args.id)
        return [...completed]
      }
      return classes(await intent(env, args, ctx))
    },
    async summary(args, ctx) { return summary(await intent(env, args, ctx)) },
    async run(args, ctx) { return {result: await apply(await intent(env, args, ctx), ctx)} },
  })
  const read = defineTool({
    name: 'trivet.campaign.read', title: 'Read campaigns and their spend',
    description: 'For provisional Google Ads spend use only account and currentMonth=true. Read finished account-local days through yesterday, daily controls, campaign totals, gaps and spendRevision. No decision source or forecast. '
      + 'account (10 digits) and month (YYYY-MM), optionally daily=true for observed local dates and daily controls: reconcile direct Google Ads spend in a closed account month, with exact decimal-string micros. Spread comparison into trivet.decision.compare with evidenceCsv, asOf, windowDays and qualification. Check unavailable fields and comparisonReasons. '
      + 'No arguments: list Trivet campaigns. For list and window reads pass nextCursor as cursor until null. Optional pageSize up to 500. campaign_page totals cover that page only. createKey alone: locate this agent’s local create by its original idempotency key. id: check read, pending, uncertainty, network_state, drift and effectiveCapMicros. Only rely on confirmed headroomMicros. '
      + 'from and to (UTC dates, to exclusive): spend, impressions, clicks and conversions by utm source and campaign, by day, with as_of, coverage and '
      + 'status complete, partial (reasons), no_source or read_failed. A 0 under complete is a real zero.',
    scope: 'campaigns:read', readOnly: true, classes: ['sensitive'], clauses: [...clauses, 'ADS-HISTORY-001'],
    inputSchema: {type: 'object', additionalProperties: false, properties: {
      id, createKey: {type:'string',minLength:1,maxLength:200}, cursor: id, pageSize: {type:'integer',minimum:1,maximum:500}, from: date, to: date, account: {type: 'string', pattern: '^[0-9]{10}$'},
      currentMonth: {type: 'boolean', const:true}, daily: {type: 'boolean'},
      month: {type: 'string', pattern: '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'},
    }},
    outputSchema: {type: 'object'}, untrusted: true,
    classify(_args, ctx) { permit(ctx.person); return [{class: 'sensitive', facts: {kind: 'advertising', measure: 1}}] },
    async run(args, ctx) {
      permit(ctx.person)
      if (args.currentMonth !== undefined) {
        if (args.currentMonth !== true || typeof args.account !== 'string' || Object.keys(args).length !== 2)
          throw new ToolRefusal('invalid_arguments', 'Supply only account and currentMonth=true for provisional Google Ads spend.')
        return {result: await googleMonth(env, ctx, args.account, {currentMonth:true})}
      }
      if (args.account !== undefined || args.month !== undefined || args.daily !== undefined) {
        if (typeof args.account !== 'string' || typeof args.month !== 'string' || Object.keys(args).some(key => !['account','month','daily'].includes(key)))
          throw new ToolRefusal('invalid_arguments', 'Supply account and month with optional daily for Google Ads.')
        return {result: await googleMonth(env, ctx, args.account, {month:args.month,daily:args.daily === true})}
      }
      const window = windowOf(args)
      const admitted = await campaignAuthority(ctx)
      if (!admitted) throw new ToolRefusal('authority_changed','Campaign authority is no longer current.')
      async function checked<T>(result: T) {
        if (await campaignAuthority(ctx) !== admitted) throw new ToolRefusal('authority_changed','Authority changed during the campaign read.')
        return {result}
      }
      if (typeof args.createKey === 'string') {
        if (Object.keys(args).length !== 1) throw new ToolRefusal('invalid_arguments','Supply createKey alone.')
        const id = await hash('trivet.campaign.apply',ctx.person.id,ctx.agent.id,args.createKey)
        const row = await loadCampaign(ctx.db,id)
        return checked(row ? {found:true,campaign:view(row)} : {found:false})
      }
      if (args.id && (args.cursor || args.pageSize)) throw new ToolRefusal('invalid_arguments','Pagination is for multi-campaign reads only.')
      if (args.cursor && !await loadCampaign(ctx.db,String(args.cursor)))
        throw new ToolRefusal('invalid_arguments','Unknown campaign cursor. Start again without cursor.')
      const network = adNetwork(env)
      if (args.id) {
        const row = await campaign(ctx,args.id)
        return checked(window ? await spendWindow(network,[row],window.from,window.to) : await reconcile(network,row,ctx,admitted))
      }
      const {campaigns,nextCursor} = await listCampaigns(ctx.db,args.cursor as string | undefined,Number(args.pageSize ?? 500))
      if (window) {
        const page = await spendWindow(network,campaigns,window.from,window.to,Boolean(args.cursor || nextCursor))
        return checked({...page,nextCursor})
      }
      return checked({campaigns: campaigns.map(row => view(row)), nextCursor, network: network.name, connected: !network.missing.length,
        ...(network.missing.length ? {needs: network.missing} : {})})
    },
  })
  return [apply_, read]
}
