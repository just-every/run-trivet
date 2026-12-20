import { googleMonth } from './google.ts'
import { defineTool, ToolRefusal, type ToolContext, type ClassAndFacts } from '../../modules/agent-door/index.ts'
import { canonical } from '../../modules/agent-door/policy/document.ts'
import type { Bindings } from '../../auth.server'
import { campaignAuthority, permit } from '../authority.ts'
import { NetworkFailure, type AdNetwork, type CampaignSpec, type DesiredStatus, type NetworkCampaign } from './network.ts'
import { adNetwork } from './providers.ts'
import { campaignSchema, changeSchema, changed, decimal, FieldError, minorUnits, newCampaign } from './spec.ts'
import { spendWindow } from './spend.ts'
import { beginChange, failChange, deleteCampaign, hash, insertCampaign, listCampaigns, loadCampaign, markPending, observe, view, type Campaign, type PendingChange } from './store.ts'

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
  return Boolean(change.expectedVersion && found.version && found.version !== change.expectedVersion) &&
    (Object.keys(change.set) as (keyof CampaignSpec)[]).every(field => canonical(found[field]) === canonical(change.set[field]))
}

/** Run one network write, recording the answer. An unusable answer leaves the outcome pending. */
async function write(ctx: ToolContext, admitted: string, row: Pick<Campaign, 'id' | 'observed' | 'networkId'>, op: string, send: () => Promise<NetworkCampaign>,
  intended: {spec?: CampaignSpec; status?: DesiredStatus; patchId?: string; change?: PendingChange}) {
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
    await observe(ctx.db, row.id, observed, at, intended)
    return {state: 'applied', providerWrites: 1, campaign: view((await loadCampaign(ctx.db, row.id))!)}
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
  if (i.op === 'change') {
    const current = await network.read(row.networkId).catch(error => { throw unavailable(error) })
    if (current.id !== row.networkId || current.currency !== row.spec.currency) throw new ToolRefusal('network_unavailable', 'The network returned a different campaign.')
    let base = row, next = i.next
    if (row.observed?.patchId) {
      const confirmed = readback(row, current)
      if (!confirmed.spec || !await observe(ctx.db, row.id, current, new Date(ctx.now()).toISOString(), confirmed, row))
        throw new ToolRefusal('campaign_unconfirmed', 'Read the previous change back before changing this campaign.')
      // Carry forward only confirmed fields. Never increase the amount authorised
      // at classification if the overlapping request reduced the cap.
      base = {...row, spec: confirmed.spec, revision: confirmed.revision, pending: null}
      if (i.set.capMicros !== undefined && i.set.capMicros - base.spec.capMicros > Math.max(0, i.next.capMicros - row.spec.capMicros))
        throw new ToolRefusal('revision_conflict', 'The cap changed. Read the campaign and request the increase again.')
      try { next = changed(base.spec, i.set, network.source, row.key).next }
      catch (error) { argument(error, 'set.') }
    }
    if (i.set.capMicros !== undefined && next.capMicros - current.capMicros > Math.max(0, i.next.capMicros - row.spec.capMicros))
      throw new ToolRefusal('revision_conflict','The network cap is lower. Reconcile to that lower limit before requesting an increase.')
    const spent = Math.max(current.spentMicros,row.observed?.spentMicros ?? 0)
    if (next.capMicros < spent) throw new ToolRefusal('cap_below_spend',
      `The campaign has spent ${next.currency} ${decimal(spent, next.currency)}, more than the new cap; nothing was sent.`, {field: 'set.capMicros'})
    const change = {expectedVersion: current.version, set: i.set}
    if (!await beginChange(ctx.db, base, requestId, change))
      throw new ToolRefusal('revision_conflict', 'The campaign changed. Read it again before retrying.')
    return write(ctx, admitted, row, 'change', () => network.update(row.networkId!, requestId, current.version, i.set),
      {spec: next, patchId: requestId, change})
  }
  if (i.op === 'resume') {
    const current = await network.read(row.networkId).catch(error => { throw unavailable(error) })
    const latest = await loadCampaign(ctx.db,row.id)
    if (!latest || latest.revision !== row.revision || latest.pending !== row.pending ||
        current.id !== row.networkId || current.currency !== row.spec.currency || current.capMicros > row.spec.capMicros ||
        current.status === 'stopped' || current.spentMicros < (row.observed?.spentMicros ?? 0))
      throw new ToolRefusal('campaign_unconfirmed','Read back and reconcile campaign state before resuming.')
    const cap = Math.min(current.capMicros,row.spec.capMicros)
    if (current.spentMicros >= cap) throw new ToolRefusal('cap_reached',
      `The campaign has spent its hard cap of ${row.spec.currency} ${decimal(cap, row.spec.currency)}; nothing was sent.`,
      {next: 'Keep paused unless authorised to raise capMicros under company policy. Verify the change before resuming.'})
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
    return {spec: {...row.spec, ...change.set}, revision: row.revision + 1}
  }
  if (op !== 'pause' && op !== 'resume' && op !== 'stop') return {}
  const status = statuses[op]
  // Versions are opaque. An unchanged version or a different status leaves the write open.
  const baseline = row.observed?.beforeStatusVersion ?? row.observed?.version
  if (found.status !== status || baseline === undefined || !found.version || found.version === baseline) return {pending: op}
  return {status, revision: row.revision + 1}
}

async function reconcile(network: AdNetwork, row: Campaign, ctx: ToolContext) {
  if (network.missing.length) return {read: 'no_source', reasons: ['network_not_connected'], needs: network.missing, campaign: view(row)}
  if (row.network !== network.name || row.source !== network.source)
    return {read:'read_failed',detail:'This campaign belongs to a different network connection.',campaign:view(row)}
  try {
    const found = row.networkId ? await network.read(row.networkId) : await network.find(row.id)
    if (!found) {
      return {read:'read_failed', campaign:view(row), detail:'No match yet. Keep the original create key and reconcile with the broker before retrying.'}
    }
    if ((row.networkId && found.id !== row.networkId) || found.currency !== row.spec.currency) throw new NetworkFailure('unavailable', 'The network returned a different campaign.')
    const intent = readback(row, found)
    const saved = await observe(ctx.db, row.id, found, new Date(ctx.now()).toISOString(), intent, row)
    return {read: 'complete', resolved: saved && !intent.pending ? row.pending : null, campaign: view((await loadCampaign(ctx.db, row.id))!)}
  } catch (error) {
    if (!(error instanceof NetworkFailure)) throw error
    return {read: 'read_failed', detail: error.message, campaign: view(row)}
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
      + 'No arguments: list Trivet campaigns. For list and window reads pass nextCursor as cursor until null. Optional pageSize up to 500. campaign_page totals cover that page only. createKey alone: locate this agent’s local create by its original idempotency key. id: read one back from the ad network (status, review, spend to date, drift from what Trivet set). '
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
        return checked(window ? await spendWindow(network,[row],window.from,window.to) : await reconcile(network,row,ctx))
      }
      const {campaigns,nextCursor} = await listCampaigns(ctx.db,args.cursor as string | undefined,Number(args.pageSize ?? 500))
      if (window) {
        const page = await spendWindow(network,campaigns,window.from,window.to,Boolean(args.cursor || nextCursor))
        return checked({...page,nextCursor})
      }
      return checked({campaigns: campaigns.map(view), nextCursor, network: network.name, connected: !network.missing.length,
        ...(network.missing.length ? {needs: network.missing} : {})})
    },
  })
  return [apply_, read]
}
