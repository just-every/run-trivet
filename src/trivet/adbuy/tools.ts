import { googleMonthLeft, monthLeft } from '../budget/month-left.ts'
import { googleMonth } from './google.ts'
import { prepareBearerWrite, defineTool, ToolRefusal, type ToolContext, type ClassAndFacts } from '../../modules/agent-door/index.ts'
import { withMoneyDisplay } from '../../modules/agent-door/page-words.ts'
import { canonical } from '../../modules/agent-door/policy/document.ts'
import type { Bindings } from '../../auth.server'
import { campaignAuthority, facts, permit } from '../authority.ts'
import { credited } from '../credited.ts'
import { heldReport } from '../held-read.ts'
import { NetworkFailure, tokenRefused, type AdNetwork, type CampaignSpec, type DesiredStatus, type NetworkCampaign } from './network.ts'
import { adNetwork } from './providers.ts'
import { audienceSchema, creativeSchema, campaignSchema, changeSchema, changed, FieldError, minorUnits, newCampaign, publicUrl } from './spec.ts'
import { pendingReduction, quote, restarts, statuses, summary, money, type Intent } from './review.ts'
import { figures } from './asked.ts'
import { refusePassed } from './dates.ts'
import { closeFrom, closing, lookFor, notClosable, noteEmpty, noteFound } from './lost.ts'
import { stopIfAsked } from './stop.ts'
import { needsNewYes, refuseStopped, stoppedByPerson, stoppedLines } from './stopped.ts'
import { takeBack, takeBackSummary } from './take-back.ts'
import { spendWindow } from './spend.ts'
import { managedSpend, googleSpend } from './paid-spend.ts'
import { parseResults, resultsOnly, resultsSchema, sourceResults } from './results.ts'
import { campaignDecisions, decisionChoices, decisionEvidence, latestDecisions, savedDecision, saveDecision, type DecisionChoice } from './decisions.ts'
import { allCampaigns, beginChange, failChange, deleteCampaign, hash, insertCampaign, listCampaigns, pendingCampaigns, loadCampaign, campaignTags, commitments, markPending, taggedCampaigns, closedAsLost, foundAgain, newer, observationIssue, flagObservation, observe, view, type Campaign, type PendingChange } from './store.ts'

const ops = ['create', 'change', 'pause', 'resume', 'stop', 'close', 'take_back'] as const
type Op = typeof ops[number]
const id = {type: 'string', pattern: '^[a-f0-9]{64}$'}
const date = {type: 'string', format: 'date'}
const clauses = ['ADS-CHANGE-001', 'ADS-AGENT-001']

function connected(env: Bindings) {
  const network = adNetwork(env)
  if (network.missing.length) throw new ToolRefusal('network_not_connected',
    `No ad network is connected for this call. The owner must check these requirements. ${network.missing.join('. ')}.`,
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

const mendRejected = 'The network rejected this ad and does not run it. network_state.review gives its reason. To mend it, use trivet.campaign.apply with op change, this id, the current revision and '
  + 'set.creative (the whole creative) or whatever else the reason names, then read the id until network_state.status leaves in_review. If it still says rejected right after the change, use op pause and then op resume to send the changed ad again. The cap stays as it is. Use op stop to give it up.'
const checkRevision = 'Call trivet.campaign.read with id alone. Reconcile earlier changes before proposing a new one at the current revision.'

const notLost = (row: Campaign, reason: string) => new ToolRefusal('campaign_unconfirmed', reason, {...(!row.networkId && !row.search?.found && closeFrom(row) ?{close_from: closeFrom(row)} : {}),
  next: 'Read the id with trivet.campaign.read. Until the purchase is closed or found, its cap counts in full. Do not repeat the purchase.'})

async function intent(env: Bindings, args: Record<string, unknown>, ctx: ToolContext): Promise<Intent> {
  permit(ctx.person)
  const op = args.op as Exclude<Op, 'take_back'>
  const network = connected(env)
  if (op === 'create') {
    if (!args.campaign) throw new ToolRefusal('invalid_arguments', 'create needs campaign.', {field: 'campaign'})
    try { return {op, network, launch: args.launch === true, ...newCampaign(args.campaign as Record<string, unknown>, network.source)} }
    catch (error) { argument(error, 'campaign.') }
  }
  const row = await campaign(ctx, args.id)
  if (row.network !== network.name || row.source !== network.source)
    throw new ToolRefusal('network_mismatch','This campaign belongs to a different network connection.')
  if (op === 'close') {
    const reason = closedAsLost(row) ? null : notClosable(row, new Date(ctx.now()).toISOString())
    if (reason) throw notLost(row, reason)
    return {op, network, row}
  }
  if (op !== 'stop') await refuseStopped(ctx, row)
  if (row.pending === 'stop' && op !== 'stop') throw new ToolRefusal('campaign_unconfirmed','Read the pending Stop back before another action.')
  if (row.status === 'stopped' && op !== 'stop') throw new ToolRefusal('campaign_stopped', 'This campaign is permanently stopped.', {next: 'Leave Stop in place. Check any earlier request separately.'})
  if (op !== 'change') return {op, network, row}
  if (!args.set) throw new ToolRefusal('invalid_arguments', 'change needs set.', {field: 'set'})
  if (args.revision !== row.revision) throw new ToolRefusal('revision_conflict', `This change needs the current campaign revision (${row.revision}).`,
    {current_revision: row.revision, next: checkRevision})
  if (row.observed?.patchId) throw new ToolRefusal('revision_conflict', 'A change is in flight.', {next: checkRevision})
  if (row.pending === 'change' || row.observed?.pendingChange) throw new ToolRefusal('campaign_unconfirmed',
    'A previous change is still unconfirmed.', {next: 'Read the campaign with trivet.campaign.read {id} to reconcile it first.'})
  try { return {op, network, row, ...changed(row.spec, args.set as Record<string, unknown>, network.source, row.key)} }
  catch (error) { argument(error, 'set.') }
}

const today = (ctx: ToolContext) => new Date(ctx.now()).toISOString().slice(0, 10)
function classes(i: Intent, today: string): ClassAndFacts[] {
  const money = (amount: number, currency: string): ClassAndFacts =>
    ({class: 'money', facts: {measure: minorUnits(amount, currency), currency, counterparty: 'known'}})
  const publicFacing: ClassAndFacts = {class: 'external', facts: {measure: 1, counterparty: 'public'}}
  if (i.op === 'create') return [money(i.spec.capMicros, i.spec.currency), publicFacing]
  if (i.op === 'resume') return [{class: 'live', facts: {measure: 1, service: i.network.name}}]
  if (i.op !== 'change') return [{class: 'standard', facts: {measure: 1}}]
  const found: ClassAndFacts[] = []
  if (i.next.capMicros > i.row.spec.capMicros) found.push(money(i.next.capMicros - i.row.spec.capMicros, i.next.currency))
  if (i.set.name !== undefined || i.set.audience || i.set.creative) found.push(publicFacing)
  // An ended campaign runs again with a later end date, as it would after a resume.
  if (restarts(i, today)) found.push({class: 'live', facts: {measure: 1, service: i.network.name}})
  return found.length ? found : [{class: 'standard', facts: {measure: 1}}]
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
    if (await campaignAuthority(ctx) !== admitted || !await prepareBearerWrite(ctx, 'SELECT 1 WHERE').first()) {
      if (intended.patchId) await failChange(ctx.db,row.id,intended.patchId,true)
      if (op === 'create') await deleteCampaign(ctx.db,row.id)
      throw new ToolRefusal('authority_changed','Authority changed before this dispatch. Ask the operator to check any earlier request.')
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
    if (error.details.needs) throw unavailable(error)
    // Network messages and arbitrary detail strings may quote report values.
    const {code,field} = error.details
    const fields = [...Object.keys(campaignSchema.properties),
      ...Object.keys(creativeSchema.properties).map(key=>'creative.'+key),
      ...Object.keys(audienceSchema.properties).map(key=>'audience.'+key)]
    throw new ToolRefusal('network_refused', `The ad network refused this ${op}. Check any earlier request separately.`,
      {...(code && /^[a-z_]+$/.test(code) ? {network_code:code} : {}), ...(field && fields.includes(field) ? {field} : {})})
  }
}

function checkSettings(current: NetworkCampaign, expected: CampaignSpec) {
  if ((Object.keys(expected) as (keyof CampaignSpec)[]).some(field => canonical(current[field]) !== canonical(expected[field])))
    throw new ToolRefusal('campaign_unconfirmed', 'Broker settings differ from the proposal. Read the campaign and reconcile drift before proceeding.')
}

async function apply(i: Intent, ctx: ToolContext, admitted: string, live: boolean) {
  if (!ctx.idempotencyKey) throw new ToolRefusal('idempotency_key_required', 'A campaign write needs an idempotency_key.')
  if (await campaignAuthority(ctx) !== admitted) throw new ToolRefusal('authority_changed','Campaign authority is no longer current.')
  const requestId = await hash('trivet.campaign.apply', ctx.person.id, ctx.agent.id, ctx.idempotencyKey)
  if (i.op === 'create') {
    const existing = await loadCampaign(ctx.db, requestId)
    if (existing?.networkId) return {state: 'applied', providerWrites: 0, campaign: view(existing)}
    await needsNewYes(ctx, i)
    const inserted = await insertCampaign(ctx, {id: requestId, network: i.network.name, source: i.network.source, key: i.key, spec: i.spec,
      status: i.launch ? 'active' : 'paused'})
    if (!inserted) throw new ToolRefusal('campaign_unconfirmed','This create already exists. Read it before another request.',{id:requestId})
    return write(ctx, admitted, {id: requestId, observed: null, networkId: null}, 'create', () => i.network.create(requestId, i.spec, i.launch ? 'active' : 'paused'), {})
  }
  const {row, network} = i
  if (i.op === 'close') {
    const at = new Date(ctx.now()).toISOString(), answer = async () => view((await loadCampaign(ctx.db, row.id))!)
    if (closedAsLost(row)) return {state: 'closed', providerWrites: 0, campaign: view(row)}
    if (await lookFor(ctx.db, network, row, at).catch(error => { throw unavailable(error) })) return {state: 'found', providerWrites: 0, campaign: await answer(),
      next: 'The network knows this purchase, so it was not closed and its cap counts as before. Read the id.'}
    const {meta} = await prepareBearerWrite(ctx, closing.sql, ...closing.values(row, {id: ctx.person.id, label: ctx.actor.label}, at)).run()
    const latest = (await loadCampaign(ctx.db, row.id))!
    if (!meta.changes && !closedAsLost(latest)) throw notLost(latest, notClosable(latest, at) ?? 'The purchase was not closed. Check current access.')
    return {state: 'closed', providerWrites: 0, campaign: view(latest),
      next: 'Its cap no longer counts and its cost stays unknown. Trivet goes on looking every hour. If campaign.foundAgain appears on a later read, tell the owner at once.'}
  }
  if (!row.networkId) throw new ToolRefusal('campaign_unconfirmed', 'The network has not confirmed this campaign yet.',
    {next: 'Read the campaign with trivet.campaign.read {id} to reconcile it first.'})
  if (i.op === 'change' || i.op === 'resume') {
    if (await campaignAuthority(ctx) !== admitted || !await prepareBearerWrite(ctx,'SELECT 1 WHERE').first())
      throw new ToolRefusal('authority_changed','Authority changed before preflight.')
    const current = await network.read(row.networkId).catch(error => { throw unavailable(error) })
    if (await campaignAuthority(ctx) !== admitted) throw new ToolRefusal('authority_changed','Authority changed during preflight.')
    const issue = observationIssue(row, current)
    if (issue) {
      await flagObservation(ctx.db, row, issue)
      throw new ToolRefusal('campaign_unconfirmed', 'Reconcile the broker observation before dispatch.', {reason: issue})
    }
    const base = await observe(ctx.db, row, current, new Date(ctx.now()).toISOString(), {pending: row.pending})
    const reduction = i.op === 'resume' && pendingReduction(row)
    const matched = reduction && row.observed?.pendingChange && confirms(row.observed.pendingChange, current)
    if (!base || current.status === 'stopped' || (base.pending && !matched))
      throw new ToolRefusal('campaign_unconfirmed','Read back and reconcile campaign state before another change or resume.')
    // A rejected ad is mended by changing it. Resuming it as it stands asks for the same answer again.
    if (i.op === 'resume' && current.status === 'rejected')
      throw new ToolRefusal('campaign_unconfirmed', 'The ad network rejected this ad, so it cannot be resumed as it is.', {next: mendRejected})
    if (current.status !== row.status && current.status !== 'rejected' && !(row.status === 'active' && current.status === 'in_review'))
      throw new ToolRefusal('campaign_unconfirmed', `The network says this campaign is ${current.status}, but ${row.status} was asked for. Settle that before changing or resuming it.`,
        {next: 'Use op pause to settle it, or stop to end it. Read the id again, then change or resume.'})
    if (i.op !== 'change') {
      if (current.capMicros > base.spec.capMicros)
        throw new ToolRefusal('campaign_unconfirmed','Reconcile the higher network cap before resuming.')
      if (current.spentMicros >= current.capMicros) throw new ToolRefusal('cap_reached',
        'The campaign has reached its hard cap.',
        {next: 'Keep paused unless authorised to raise capMicros under company policy. Verify the change before resuming.'})
      checkSettings(current, reduction ? {...row.spec, capMicros: reduction} : row.spec)
      return write(ctx, admitted, base, 'resume', () => network.setStatus(row.networkId!, requestId, 'active'), {status:'active'})
    }
    // A lower broker cap cannot enlarge the amount authorised by policy.
    const authorised = Math.max(0, i.next.capMicros - row.spec.capMicros)
    if (i.set.capMicros !== undefined && i.set.capMicros - Math.min(base.spec.capMicros,current.capMicros) > authorised)
      throw new ToolRefusal('revision_conflict','Reconcile the lower limit before requesting an increase.', {next: checkRevision})
    // The campaign can be over since policy was asked, or the preflight can be the first to see it. An everyday change must not start it again.
    if (!live && restarts(i, today(ctx), current)) throw new ToolRefusal('campaign_unconfirmed',
      'This campaign has ended, so a later end date makes its ads run again.', {next: 'Read the id, then send the change again. It then asks for the authority a resume needs.'})
    // PATCH replaces just the named fields. Everything it leaves in place
    // must agree with the reviewed result, including delivery intent.
    const next = i.next
    checkSettings({...current, ...i.set}, next)
    if (next.capMicros < current.spentMicros) throw new ToolRefusal('cap_below_spend',
      'The proposed cap is below spend.', {field: 'set.capMicros'})
    const change = {expectedVersion: current.version, set: i.set}
    if (!await beginChange(ctx, base, requestId, change))
      throw new ToolRefusal('revision_conflict', 'The campaign changed.', {next: checkRevision})
    return write(ctx, admitted, base, 'change', () => network.update(row.networkId!, requestId, current.version, i.set),
      {spec: next, patchId: requestId, change})
  }
  const status = statuses[i.op]
  return write(ctx, admitted, row, i.op, () => network.setStatus(row.networkId!, requestId, status), {status})
}

function unavailable(error: unknown) {
  if (!(error instanceof NetworkFailure)) return error
  if (error.details.needs) return new ToolRefusal('network_refused', error.message, {network_code: error.details.code, needs: error.details.needs, next: tokenRefused.next})
  return new ToolRefusal(error.kind === 'refused' ? 'network_refused' : 'network_unavailable',
    'The campaign preflight read failed.', {next: 'Use trivet.campaign.read with id alone to check the broker before any new change.'})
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

// Only project validated fields from this GET after its conditional save succeeds.
// Compare with the settled intent, leaving a pending PATCH separate.
function brokerConfiguration(found: NetworkCampaign, saved: Campaign) {
  const {name, creative, audience, startDate, endDate, dailyBudgetMicros, capMicros, currency, version} = found
  const differences: string[] = []
  function compare(path: string, actual: unknown, intended: unknown) {
    if (canonical(actual) !== canonical(intended)) differences.push(path)
  }
  for (const field of ['name','startDate','endDate','dailyBudgetMicros','capMicros'] as const)
    compare(field,found[field],saved.spec[field])
  for (const field of ['headline','body','imageUrl','destination'] as const)
    compare('creative.'+field,creative[field],saved.spec.creative[field])
  for (const field of ['locations','ageMin','ageMax','languages','keywords','interests'] as const)
    compare('audience.'+field,audience[field],saved.spec.audience[field])
  return {freshness:'current', version, as_of:saved.observedAt, differences,
    name, creative, audience, startDate, endDate, dailyBudgetMicros, capMicros, currency}
}

async function reconcile(network: AdNetwork, row: Campaign, ctx: ToolContext, admitted: string) {
  const failed = (reason: string, detail: string, cached = row) => ({
    read:'read_failed', brokerConfiguration:null, reasons:[reason], detail, resolved:null, campaign:view(cached,reason),
  })
  if (network.missing.length) return {read: 'no_source', brokerConfiguration:null, reasons: ['network_not_connected'], needs: network.missing, campaign: view(row,'network_not_connected')}
  if (row.network !== network.name || row.source !== network.source)
    return failed('network_mismatch','This campaign belongs to a different network connection.')
  try {
    const found = row.networkId ? await network.read(row.networkId, 'inspection') : await network.find(row.id)
    if (!found) {
      await noteEmpty(ctx.db, row.id, new Date(ctx.now()).toISOString())
      const latest = await campaign(ctx, row.id)
      return {...failed('campaign_unconfirmed',closedAsLost(latest) ? 'No match. This purchase was closed as lost, so its cap is not counted. Trivet goes on looking. Do not repeat the purchase to replace it unless the owner decides so.'
        : 'No match yet. Keep the original create key and check with the broker. Do not repeat the purchase.',latest),
        ...(latest.search && !latest.search.found ? {lookups: {foundNothingSince: latest.search.first, last: latest.search.last, count: latest.search.lookups, closeFrom: closeFrom(latest)}} : {})}
    }
    if (await campaignAuthority(ctx) !== admitted) throw new ToolRefusal('authority_changed','Authority changed during the campaign read.')
    if (!row.networkId) await noteFound(ctx.db, row.id, new Date(ctx.now()).toISOString())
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
    if (!saved) {
      const taken = !latest.networkId && await ctx.db.prepare('SELECT 1 FROM trivet_campaigns WHERE network_id=? AND source=? AND id<>?')
        .bind(found.id,latest.source,latest.id).first()
      if (taken) return failed('campaign_unconfirmed','The broker answered with a campaign that already belongs to another one here. Ask the broker which campaign this purchase made. Do not repeat the purchase.',latest)
      return failed('campaign_changed','The campaign moved during readback. Read it again.',await campaign(ctx,row.id))
    }
    return {read: saved.pending ? 'partial' : 'complete', ...(saved.pending ? {reasons:['campaign_unconfirmed']} : {}),
      brokerConfiguration: brokerConfiguration(found, saved),
      resolved: intent.pending ? null : latest.pending, campaign: view(saved),
      ...(found.status === 'rejected' && !saved.pending ? {next: mendRejected} : {})}
  } catch (error) {
    if (!(error instanceof NetworkFailure)) throw error
    if (error.details.needs) return {...failed('network_refused', error.message), needs: error.details.needs, next: tokenRefused.next}
    if (error.details.named) {
      await noteFound(ctx.db, row.id, new Date(ctx.now()).toISOString())
      return failed('network_unavailable', 'The broker names a campaign for this purchase, but its answer cannot be used. The cap counts in full. Ask the broker which campaign it made. Do not repeat the purchase.', await campaign(ctx, row.id))
    }
    return failed('network_' + error.kind, error.kind === 'refused' ? 'The broker refused the read.' : error.message)
  }
}

// An approved read runs again on collection. A failed fresh report must
// be a refusal so the door cannot attach the original success receipt.
async function reportResult<T>(ctx: ToolContext, result: T) {
  if (ctx.approvers.length && result && typeof result === 'object') {
    const status = 'read' in result ? result.read : 'status' in result ? result.status : undefined
    if (status === 'read_failed' || status === 'no_source') {
      const reasons = 'reasons' in result && Array.isArray(result.reasons) ? result.reasons : []
      throw new ToolRefusal(status,'The approved report is unavailable. Check access and the source.',{reasons})
    }
  }
  return {result: await heldReport(ctx,'trivet.campaign.read',result)}
}

const nextStep: Record<DecisionChoice, string> = {
  keep: 'Nothing changes at the network. Read results again on the revisit date and record a new decision.',
  change: 'This record changes nothing at the network. Use trivet.campaign.apply with op change, this id and the current revision, then read the id again.',
  pause: 'This record does not pause delivery. Use trivet.campaign.apply with op pause and this id, then read the id until network_state.status is paused.',
  stop: 'This record does not stop delivery. Use trivet.campaign.apply with op stop and this id, then read the id until network_state.status is stopped.',
}

function decisionInput(args: Record<string, unknown>) {
  const refuse = (field: string, message: string): never => { throw new ToolRefusal('invalid_arguments', message, {field}) }
  const window = windowOf(args) ?? refuse('from', 'A decision needs the from and to of the window it judges.')
  const results = parseResults(args.results)
  const choice = args.choice as DecisionChoice, reasons = (args.reasons as string).trim()
  if (!reasons || reasons.includes('\0')) refuse('reasons', 'Give the reasons for this decision.')
  const revisit = args.revisit as string | undefined ?? null
  if (revisit === null && choice !== 'stop') refuse('revisit', 'Set the date to look at this campaign again. Only stop can leave it out.')
  if (revisit !== null && (!day.test(revisit) || !Number.isFinite(Date.parse(revisit)) || new Date(revisit).toISOString().slice(0, 10) !== revisit
    || revisit < new Date().toISOString().slice(0, 10))) refuse('revisit', 'revisit must be a real date, today or later.')
  return {window, results, choice, reasons, revisit}
}

/** Records the call on one campaign with the figures behind it. It never acts at the network. */
function decideTool(env: Bindings) {
  return defineTool({
    name: 'trivet.campaign.decide', title: 'Record a decision on a paid campaign',
    description: 'Record whether to keep, change, pause or stop a campaign bought with trivet.campaign.apply, any day of the month. Give its id, the from and to window you judged '
      + '(UTC dates, to exclusive), reasons, a revisit date (optional for stop) and results, the same inquiry rows as trivet.campaign.read. '
      + 'Trivet reads the spend and hard cap from the network and saves them with the totals of your results, never the inquiry rows. If company policy holds the call for approval, the private approval keeps them. null is unknown. Omit results when you have no inquiry records. '
      + 'Needs an idempotency_key. The owner reads the decision, its figures and what is unknown at the returned url. It does not change the campaign: follow next. Read decisions back with trivet.campaign.read and id alone.',
    scope: 'campaigns:write', readOnly: false, classes: ['sensitive'], clauses: ['ADS-DECISION-001', 'ADS-AGENT-001'],
    inputSchema: {type: 'object', additionalProperties: false, required: ['id', 'choice', 'reasons', 'from', 'to'], properties: {
      id, choice: {type: 'string', enum: [...decisionChoices]}, reasons: {type: 'string', minLength: 1, maxLength: 3000},
      revisit: date, from: date, to: date, results: resultsSchema,
    }},
    outputSchema: {type: 'object'}, untrusted: true,
    async classify(args, ctx, completed) {
      permit(ctx.person)
      if (completed) return [...completed]
      const {results} = decisionInput(args)
      await campaign(ctx, args.id)
      return facts(1 + (results?.inquiries.length ?? 0))
    },
    async summary(args, ctx) {
      const {window, results, choice, reasons, revisit} = decisionInput(args), row = await campaign(ctx, args.id)
      // Only inquiries of the window that carry this campaign's own tags speak for it, as in the saved evidence. The page counts
      // the others and adds up none of them.
      const inside = results?.inquiries.filter(item => item.day >= window.from && item.day < window.to) ?? []
      const own = inside.filter(item => item.source?.trim() === row.source && item.campaign?.trim() === row.key)
      const outside = (results?.inquiries.length ?? 0) - inside.length, elsewhere = inside.length - own.length
      const outcomes = (['funded', 'refunded', 'lost', 'open', undefined] as const)
        .map(outcome => `${own.filter(item => item.outcome === outcome).length} ${outcome ?? 'unknown'}`).filter(line => !line.startsWith('0 '))
      return {target: {id: row.id, name: quote(row.spec.name)}, items: ['Decision: ' + choice, 'Window: ' + window.from + ' to ' + window.to + ' (exclusive)',
        'Inquiries supplied: ' + (results ? `${results.inquiries.length} through ${results.through}${outcomes.length ? ` (${outcomes.join(', ')})` : ''}` : 'none, results unknown'),
        ...(outside ? [`Outside the window: ${outside} of them, left out of the outcomes here`] : []),
        ...(elsewhere ? [`Not tagged with this campaign: ${elsewhere} of them, left out of the outcomes here`] : []),
        ...resultsOnly(own).contribution.map(({currency, contributionMicros: micros}) =>
          'Contribution supplied: ' + (micros < 0 ? 'minus ' : '') + money(Math.abs(micros), currency)),
        'Revisit: ' + (revisit ?? 'not set'), 'Reasons: ' + quote(reasons),
        'Record only. No change at the network.']}
    },
    async run(args, ctx) {
      permit(ctx.person)
      if (!ctx.idempotencyKey) throw new ToolRefusal('idempotency_key_required', 'Recording a campaign decision needs an idempotency_key.')
      const {window, results, choice, reasons, revisit} = decisionInput(args)
      const decisionId = await hash('trivet.campaign.decide', ctx.person.id, ctx.agent.id, ctx.idempotencyKey)
      const request = await hash(canonical({id: args.id, ...window, results, choice, reasons, revisit}))
      const answer = (decision: Awaited<ReturnType<typeof saveDecision>>) => ({result: {state: 'recorded', providerWrites: 0, decision,
        url: ctx.origin + '/app?campaigns=' + decision.campaign + '#' + decision.campaign, next: nextStep[choice]}})
      const saved = await savedDecision(ctx.db, decisionId, request)
      if (saved) return answer(saved)
      const admitted = await campaignAuthority(ctx)
      if (!admitted) throw new ToolRefusal('authority_changed', 'Campaign authority is no longer current.')
      const network = adNetwork(env)
      const state = await reconcile(network, await campaign(ctx, args.id), ctx, admitted)
      const row = await campaign(ctx, args.id)
      const report = await spendWindow(network, await taggedCampaigns(ctx.db, row.source, row.key), window.from, window.to)
      const evidence = decisionEvidence(row, state, report, window, results, await campaignTags(ctx.db))
      if (await campaignAuthority(ctx) !== admitted) throw new ToolRefusal('authority_changed', 'Authority changed before this decision was saved. Nothing was recorded.')
      return answer(await saveDecision(ctx, request, {id: decisionId, campaign: row.id, recorded: new Date().toISOString(), choice, reasons, revisit, evidence}))
    },
  })
}

export function campaignTools(env: Bindings, reader: (ctx:ToolContext)=>Promise<void>) {
  // The door passes the same arguments object from summary to run in each
  // admission (including the fresh approval check). Keep that exact snapshot
  // for the conditional store update, never rebuild it from a later revision.
  const reviewed = new WeakMap<Record<string, unknown>, {proposal: Intent; admitted: string}>()
  // Whether policy was asked for live authority every time it looked at this call. The day and the saved campaign can move after that.
  const live = new WeakMap<Record<string, unknown>, boolean>()
  const apply_ = defineTool({
    name: 'trivet.campaign.apply', title: 'Buy, change, pause or stop a paid campaign',
    description: 'Create a campaign at the connected ad network with budget, hard lifetime cap, audience and creative (op create; launch true requests active delivery), '
      + 'change it (op change with id, revision and set, also to mend an ad the network rejected; startDate cannot change), or pause, resume or stop it (op with id). '
      + 'op close with id closes a purchase whose answer was lost, after a day of lookups that found nothing. Its cap no longer counts, its cost stays unknown, and Trivet goes on looking. If it turns up it counts again at once. It is no stop and buys nothing. '
      + 'op take_back with request (approval.id of your own request that still waits) closes that request before anyone answers it. '
      + 'Money in millionths. New money (create, or a higher capMicros) '
      + 'is classed money. Company policy governs every action, including standard pause, stop and close. Needs an idempotency_key. Use public HTTPS URLs only. '
      + 'Inspect the normalized ad on the approval page. After an uncertain create, keep the original key and arguments. Read by createKey alone, then by local id alone twice. Never buy again to recover a reply. docs/campaigns.md.',
    scope: 'campaigns:write', readOnly: false, classes: ['money', 'external', 'live', 'standard'], clauses,
    inputSchema: {type: 'object', additionalProperties: false, required: ['op'], properties: {
      op: {type: 'string', enum: [...ops]}, campaign: campaignSchema, launch: {type: 'boolean'},
      id, revision: {type: 'integer', minimum: 1}, set: changeSchema, request: {type: 'string', maxLength: 64},
    }},
    outputSchema: {type: 'object'}, untrusted: true,
    async classify(args, ctx, completed) {
      if (args.op === 'take_back') {
        permit(ctx.person)
        return completed ? [...completed] : [{class: 'standard', facts: {measure: 1}}]
      }
      // A completed call only collects its receipt, even after a later Stop or revision.
      if (completed) {
        permit(ctx.person)
        connected(env)
        if (args.op !== 'create') await campaign(ctx, args.id)
        return [...completed]
      }
      try {
        const proposal = await intent(env, args, ctx)
        await refusePassed(ctx, proposal)
        const found = classes(proposal, today(ctx))
        live.set(args, live.get(args) !== false && found.some(item => item.class === 'live'))
        return found
      } catch (error) {
        if (ctx.approvers.length && error instanceof ToolRefusal && error.code === 'revision_conflict')
          throw new ToolRefusal('approval_evidence_changed', 'The reviewed campaign changed before approval.')
        throw error
      }
    },
    async summary(args, ctx) {
      if (args.op === 'take_back') return takeBackSummary(ctx, args.request)
      const proposal = await intent(env, args, ctx)
      if (proposal.op === 'change' || proposal.op === 'resume') {
        const {creative} = proposal.op === 'change' ? proposal.next : proposal.row.spec
        if (!publicUrl(creative.destination) || (creative.imageUrl !== undefined && !publicUrl(creative.imageUrl)))
          throw new ToolRefusal('invalid_arguments', 'Replace the creative with public https URLs before proceeding.')
      }
      const admitted = await campaignAuthority(ctx)
      if (!admitted) throw new ToolRefusal('authority_changed', 'Campaign authority is no longer current.')
      reviewed.set(args, {proposal, admitted})
      return summary(proposal, today(ctx), [...await stoppedLines(ctx, proposal), ...await figures(proposal, ctx)])
    },
    async run(args, ctx) {
      permit(ctx.person)
      if (args.op === 'take_back') return {result: await takeBack(ctx, args.request)}
      const snapshot = reviewed.get(args)
      if (!snapshot) throw new ToolRefusal('approval_evidence_changed', 'Campaign review evidence is unavailable.')
      reviewed.delete(args)
      const result = await apply(snapshot.proposal, ctx, snapshot.admitted, live.get(args) === true)
      // A person can stop a purchase that is still on its way.
      if (args.op === 'create') await stopIfAsked(env, result.campaign.id)
      return {result, ...(args.op === 'create' ? {resources: [{uri: `${ctx.origin}/app?campaigns=${result.campaign.id}#${result.campaign.id}`, name: 'The ad on the Campaigns page'}]} : {})}
    },
  })
  const read = defineTool({
    name: 'trivet.campaign.read', title: 'Read campaigns and their spend',
    description: 'For provisional Google Ads spend use only account and currentMonth=true. Read finished account-local days through yesterday, daily controls, campaign totals, gaps, spendRevision and monthBudget. Not a source for a saved comparison. '
      + 'Google reporting is read-only. The operator configures an eligible Google Ads API Cloud project, one client and either offline OAuth renewal per report or a current access token. Never supply credentials here. On refresh_denied stop and ask the operator to check consent. '
      + 'account (10 digits) and month (YYYY-MM), optionally daily=true for observed local dates and daily controls: reconcile direct Google Ads spend in a closed account month, with exact decimal-string micros. Spread comparison into trivet.decision.compare with evidenceCsv, asOf, windowDays and qualification. Check unavailable fields and comparisonReasons. '
      + 'No arguments: list Trivet campaigns. For list and window reads pass nextCursor as cursor until null. Optional pageSize up to 500. campaign_page totals cover that page only. createKey alone: locate this agent’s local create by its original idempotency key. After a lost create read by ID to reconcile, then by ID again. Never buy again to get a receipt. '
      + 'The list also names source, the utm_source every ad bought here will carry, so a page or payment link can be labelled before the first purchase. '
      + 'Start with cursor "pending" and optional pageSize only for retained unresolved writes. Follow nextCursor until null. Check pending and hasPendingChange together. No broker call or proof of delivery, settlement, available funds or safe retry. Read each id separately to reconcile. '
      + 'id alone also returns decisions saved with trivet.campaign.decide, newest first. The list adds the latest decision and revisit date per campaign. '
      + 'It also adds commitments per currency: committedMicros is the most the campaigns bought here can cost in total, open caps plus what ended campaigns had spent when last read. A late charge can still add to it, and other ads in the account are not counted. Check it against the company budget before raising a cap. unconfirmedCapMicros is the part of the open caps for purchases the network never answered, which may not exist. closedAsLost names purchases closed as lost, whose caps are not counted. '
      + 'foundAgain lists closed purchases that turned up: they can run and cost money, so tell the owner first of all. '
      + 'outsideTrivet is what the latest budget draft for this month says was spent or promised elsewhere, as told, not measured. null means nobody recorded it. Its leftMicros takes that and committedHereMicros from the limit for the month: what campaigns bought here were charged this month plus what their caps still allow. Name through whenever you name leftMicros: spending elsewhere after that day is not in it. here.finalThrough is the first day that is not final. If the network cannot be read, leftAtLeastMicros is the lowest that can be left: negative means at most that much over. '
      + 'Its outlook carries the recent daily pace of the campaigns running now to the end of the month. says tells through which day the money lasts and how much the month ends over or under, basedOn the days it rests on. It is an estimate and stops nothing. Promise new money from leftMicros only: what the outlook leaves over can still be spent under the caps. null in either is unknown, except that lastsThrough null in an estimate with a limit means the money covers no day. '
      + 'The Google currentMonth read returns the same for the whole account as monthBudget. If the draft names other money, it answers twice, because only you know whether that money went through this account. notCounted lists other drafts whose money is left out. '
      + 'id alone: compare brokerConfiguration and its differences, version and as_of with saved campaign intent. Configuration cannot prove placement or settlement. Check read, pending, uncertainty, network_state, drift and effectiveCapMicros. Only rely on confirmed headroomMicros. '
      + 'status is what was asked for. Only network_state.status says what the network does: in_review and rejected ads do not run. ended true means the last day was over at network_state.as_of, whatever either status says. '
      + 'from and to (UTC dates, to exclusive): spend, impressions, clicks and conversions by utm source and campaign, by day, with as_of, coverage and '
      + 'status complete, partial (reasons), no_source or read_failed. A 0 under complete is a real zero. '
      + credited + ' Say so to the owner. '
      + 'coverage.not_final lists days whose figures can still change. coverage.not_reported lists, per campaign, finished days the network has sent no figure for yet: that cost is unknown, not zero, and is missing from totals and from network_state.spentMicros. '
      + 'For paid orders and what one buyer cost, use trivet.results.read, which needs no records from you. '
      + 'Before new money, you can also add results (one row per inquiry from your own records) to from and to, account and currentMonth, or account, month and daily=true. '
      + 'sourceResults then sets what each paid source has cost beside its inquiries, funded and refunded jobs and contribution, by week and to date, any day of the month. '
      + 'An order on a payment page counts as a row too: funded, with the order ID as id and the price less fees as contributionMicros. Spend divided by funded is what one buyer cost. '
      + 'Read gaps and unattributed first. null is unknown. Nothing is saved as a record.',
    scope: 'campaigns:read', readOnly: true, classes: ['sensitive'], clauses: [...clauses, 'ADS-HISTORY-001'],
    inputSchema: {type: 'object', additionalProperties: false, properties: {
      id, createKey: {type:'string',minLength:1,maxLength:200}, cursor: {type:'string',pattern:'^([a-f0-9]{64}|pending(:[a-f0-9]{64})?)$'},
      pageSize: {type:'integer',minimum:1,maximum:500}, from: date, to: date, account: {type: 'string', pattern: '^[0-9]{10}$'},
      currentMonth: {type: 'boolean', const:true}, daily: {type: 'boolean'},
      month: {type: 'string', pattern: '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'}, results: resultsSchema,
    }},
    outputSchema: {type: 'object'}, untrusted: true,
    classify(args, ctx) {
      permit(ctx.person)
      const results = parseResults(args.results)
      return results ? facts(1 + results.inquiries.length) : [{class: 'sensitive', facts: {kind: 'advertising', measure: 1}}]
    },
    async run({results: supplied, ...args}, ctx) {
      permit(ctx.person)
      const results = parseResults(supplied)
      if (results && !args.from && !args.to && args.currentMonth !== true && !(args.month && args.daily === true))
        throw new ToolRefusal('invalid_arguments', 'Send results with from and to, with account and currentMonth, or with account, month and daily=true.', {field: 'results'})
      type GoogleReport = Awaited<ReturnType<typeof googleMonth>>
      const withResults = async (report: GoogleReport) => {
        if (!results) return report
        const spend = googleSpend(report)
        return {...report, sourceResults: spend && sourceResults(spend, results, await campaignTags(ctx.db))}
      }
      const pendingCursor = typeof args.cursor === 'string' && args.cursor.startsWith('pending') ? args.cursor : null
      if (pendingCursor && Object.keys(args).some(key => key !== 'cursor' && key !== 'pageSize'))
        throw new ToolRefusal('invalid_arguments','Supply the pending cursor with optional pageSize alone.')
      if (args.currentMonth !== undefined) {
        if (args.currentMonth !== true || typeof args.account !== 'string' || Object.keys(args).length !== 2)
          throw new ToolRefusal('invalid_arguments', 'Supply only account and currentMonth=true for provisional Google Ads spend.')
        const report = await googleMonth(env, ctx, args.account, {currentMonth:true}, reader), monthBudget = await googleMonthLeft(ctx.db,report)
        return reportResult(ctx,{...await withResults(report),...(monthBudget ? {monthBudget} : {})})
      }
      if (args.account !== undefined || args.month !== undefined || args.daily !== undefined) {
        if (typeof args.account !== 'string' || typeof args.month !== 'string' || Object.keys(args).some(key => !['account','month','daily'].includes(key)))
          throw new ToolRefusal('invalid_arguments', 'Supply account and month with optional daily for Google Ads.')
        return reportResult(ctx,await withResults(await googleMonth(env, ctx, args.account, {month:args.month,daily:args.daily === true}, reader)))
      }
      const window = windowOf(args)
      const admitted = await campaignAuthority(ctx)
      if (!admitted) throw new ToolRefusal('authority_changed','Campaign authority is no longer current.')
      async function checkDispatch() {
        await reader(ctx)
        if (await campaignAuthority(ctx) !== admitted) throw new ToolRefusal('authority_changed','Authority changed during the campaign read.')
      }
      async function checked<T>(result: T) {
        await checkDispatch()
        return reportResult(ctx,result)
      }
      if (pendingCursor) {
        const page = await pendingCampaigns(ctx.db, pendingCursor.split(':')[1], Number(args.pageSize ?? 500))
        if (!page) throw new ToolRefusal('invalid_arguments','Unknown pending cursor. Restart with cursor "pending".')
        return checked(page)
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
      const spend = async (rows: Campaign[], {from, to}: {from: string; to: string}, paged = false) => {
        const report = await spendWindow(network, rows, from, to, paged)
        if (!results) return report
        const tags = await campaignTags(ctx.db)
        return {...report, sourceResults: sourceResults(managedSpend(report, rows, tags, from, to), results, tags)}
      }
      const stops = async (ids: string[]) => { const stoppedBy = await stoppedByPerson(ctx,ids); return stoppedBy.length ? {stoppedByPerson: stoppedBy} : {} }
      if (args.id) {
        const row = await campaign(ctx,args.id)
        await checkDispatch()
        return checked(window ? await spend([row],window)
          : {...await reconcile(network,row,ctx,admitted), ...await stops([row.id]), decisions: await campaignDecisions(ctx.db,[row.id])})
      }
      const {campaigns,nextCursor} = await listCampaigns(ctx.db,args.cursor as string | undefined,Number(args.pageSize ?? 500))
      if (window) {
        await checkDispatch()
        const page = await spend(campaigns,window,Boolean(args.cursor || nextCursor))
        return checked({...page,nextCursor})
      }
      const bought = await allCampaigns(ctx.db)
      await checkDispatch()
      // For a month after it turned up, so that whoever reads next tells the owner.
      const month = new Date(ctx.now() - 30 * 864e5).toISOString()
      const turnedUp = bought.flatMap(row => { const again = foundAgain(row); return again && again.foundAt > month ? [{id: row.id, name: row.spec.name, ...again}] : [] })
      return checked({...(turnedUp.length ? {foundAgain: turnedUp} : {}), ...await stops(campaigns.map(row => row.id)), campaigns: campaigns.map(row => view(row)), decisions: await latestDecisions(ctx.db,campaigns.map(row => row.id)),
        commitments: commitments(bought), outsideTrivet: await monthLeft(ctx.db,bought,ctx.now(),network), nextCursor, network: network.name, connected: !network.missing.length,
        ...(network.missing.length ? {needs: network.missing} : {source: network.source})})
    },
  })
  return [withMoneyDisplay(apply_, {money: {USD: 'minor'}, summary: {USD: 'major'}}), read, decideTool(env)]
}
