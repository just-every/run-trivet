import { prepareBearerWrite, type ToolContext } from '../../modules/agent-door/index.ts'
import { canonical } from '../../modules/agent-door/policy/document.ts'
import { isWithheld, type CampaignSpec, type DesiredStatus, type NetworkCampaign } from './network.ts'

export interface PendingChange {
  expectedVersion: string
  set: Partial<CampaignSpec>
}

interface PendingEvidence {
  uncertainty?: string
  beforeStatusVersion?: string
  pendingChange?: PendingChange
  patchId?: string
}

export interface Campaign {
  id: string; network: string; networkId: string | null; source: string; key: string
  spec: CampaignSpec; status: DesiredStatus; revision: number
  /** The write whose outcome the network has not confirmed yet. */
  pending: string | null
  observedJson: string | null
  observed: (NetworkCampaign & PendingEvidence) | null; observedAt: string | null
  created: string; updated: string; actor: string
  /** What the lookups for a purchase without an answer found (lost.ts). Null if none has come back empty. */
  search: { first: string; last: string; lookups: number; closed: string | null; by: string | null; found: string | null } | null
}
type Row = Omit<Campaign, 'spec' | 'observed' | 'observedJson' | 'key' | 'search'> & { utm: string; spec: string; observed: string | null; search: string | null }

const columns = `id,network,network_id AS networkId,source,utm,spec,status,revision,pending,observed,observed_at AS observedAt,created,updated,actor,
  (SELECT json_object('first',first_empty,'last',last_empty,'lookups',lookups,'closed',closed_at,'by',closed_by,'found',found_at)
    FROM trivet_lost_purchases WHERE campaign=trivet_campaigns.id) AS search`
const parse = ({ utm, spec, observed, search, ...row }: Row): Campaign =>
  ({ ...row, key: utm, spec: JSON.parse(spec), observedJson: observed, observed: observed ? JSON.parse(observed) : null, search: search ? JSON.parse(search) : null })

/** Closed after a day of lookups that found nothing, and not found since. Its spend stays unknown and its cap is not counted. */
export const closedAsLost = ({networkId, search}: Campaign) => Boolean(!networkId && search?.closed && !search.found)
/** Closed as lost, and then the network named it after all. It counts like any other. */
export const foundAgain = ({search}: Campaign) => search?.closed && search.found ? {closedAt: search.closed, foundAt: search.found} : null

export async function hash(...parts: string[]) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts)))
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('')
}

export async function loadCampaign(db: D1Database, id: string) {
  const row = await db.prepare(`SELECT ${columns} FROM trivet_campaigns WHERE id=?`).bind(id).first<Row>()
  return row ? parse(row) : null
}

export async function listCampaigns(db: D1Database, cursor: string | undefined, size: number) {
  const {results} = await db.prepare(`SELECT ${columns} FROM trivet_campaigns
    WHERE ? IS NULL OR (created,rowid) < (SELECT created,rowid FROM trivet_campaigns WHERE id=?)
    ORDER BY created DESC, rowid DESC LIMIT ?`).bind(cursor ?? null,cursor ?? null,size+1).all<Row>()
  const campaigns = results.slice(0,size).map(parse)
  return {campaigns,nextCursor:results.length > size ? campaigns.at(-1)!.id : null}
}

/** Every source and campaign tag Trivet has bought under, so a result can match a campaign outside the current page. */
export interface CampaignTag { id: string; source: string; campaign: string; created: string }
export async function campaignTags(db: D1Database) {
  return (await db.prepare('SELECT id,source,utm AS campaign,created FROM trivet_campaigns').all<CampaignTag>()).results
}

/** Every campaign bought under one source and campaign tag. Results join on that tag, so their spend has to as well. */
export async function taggedCampaigns(db: D1Database, source: string, key: string) {
  return (await db.prepare(`SELECT ${columns} FROM trivet_campaigns WHERE source=? AND utm=?`).bind(source,key).all<Row>()).results.map(parse)
}

/** Its last day was over when the network last answered. Network days are UTC. */
export const pastEnd = ({observed, observedAt}: Campaign) =>
  Boolean(observed?.endDate && observedAt!.slice(0, 10) > observed.endDate)
/** Nothing Trivet asked for is unanswered and the network's answers agree. */
const isSettled = ({observed: o, pending}: Campaign) => Boolean(o && !pending && !o.pendingChange && !o.uncertainty)
export const isStopped = (c: Campaign) => isSettled(c) && c.observed!.status === 'stopped'
export const highestCap = ({spec, observed: o}: Campaign) =>
  Math.max(spec.capMicros, o?.capMicros ?? 0, o?.pendingChange?.set.capMicros ?? 0, o?.spentMicros ?? 0)

export const allCampaigns = async (db: D1Database) =>
  (await db.prepare(`SELECT ${columns} FROM trivet_campaigns`).all<Row>()).results.map(parse)

/**
 * The most the campaigns bought here can cost in total, per currency. One that can still spend counts its whole
 * cap, the highest of the saved, requested and network figures. One the network has ended counts what it had
 * spent when last read, which a late charge can still raise. A purchase the network never named counts as open,
 * and is also named on its own, because it may not exist. Once it is closed as lost it leaves both figures.
 */
export interface Commitment {
  currency: string; openCampaigns: number; openCapMicros: number
  unconfirmedPurchases: number; unconfirmedCapMicros: number
  closedCampaigns: number; closedSpentMicros: number; closedReadSince: string | null
  committedMicros: number
  /** Purchases closed as lost, whose caps are in none of the figures above. Left out if there are none. */
  closedAsLost?: { campaigns: string[]; capMicros: number }
}
export function commitments(campaigns: Campaign[]) {
  const totals = new Map<string, Commitment>()
  for (const c of campaigns) {
    const {currency} = c.spec, o = c.observed
    if (!totals.has(currency)) totals.set(currency, {currency, openCampaigns: 0, openCapMicros: 0, unconfirmedPurchases: 0, unconfirmedCapMicros: 0,
      closedCampaigns: 0, closedSpentMicros: 0, closedReadSince: null, committedMicros: 0})
    const total = totals.get(currency)!
    if (closedAsLost(c)) {
      const lost = total.closedAsLost ??= {campaigns: [], capMicros: 0}
      lost.campaigns.push(c.id)
      lost.capMicros += highestCap(c)
    } else if (o && (isStopped(c) || isSettled(c) && pastEnd(c))) {
      total.closedCampaigns++
      total.closedSpentMicros += o.spentMicros
      if (!total.closedReadSince || c.observedAt! < total.closedReadSince) total.closedReadSince = c.observedAt
    } else {
      total.openCampaigns++
      total.openCapMicros += highestCap(c)
      if (!o && !c.search?.found) {
        total.unconfirmedPurchases++
        total.unconfirmedCapMicros += highestCap(c)
      }
    }
    total.committedMicros = total.openCapMicros + total.closedSpentMicros
  }
  return [...totals.values()].sort((a, b) => a.currency < b.currency ? -1 : 1)
}

type PendingRow = Pick<Campaign,'id'|'revision'|'pending'|'updated'> & {
  intentStatus: DesiredStatus; uncertainty: string | null; hasPendingChange: number | null; closedAsLost: string | null
}

// A status request can mask a separate PATCH. Keep both on one row, without
// loading the proposal, the requested fields or the full broker observation.
export async function pendingCampaigns(db: D1Database, cursor: string | undefined, size: number) {
  // A resolved campaign still anchors the next page.
  const anchor = cursor ? await db.prepare('SELECT created,rowid FROM trivet_campaigns WHERE id=?')
    .bind(cursor).first<{created:string;rowid:number}>() : null
  if (cursor && !anchor) return null
  const {results} = await db.prepare(`SELECT id,revision,status AS intentStatus,pending,updated,
      json_extract(observed,'$.uncertainty') AS uncertainty,
      json_type(observed,'$.pendingChange')='object' AS hasPendingChange,
      (SELECT closed_at FROM trivet_lost_purchases WHERE campaign=trivet_campaigns.id AND network_id IS NULL AND found_at IS NULL) AS closedAsLost
    FROM trivet_campaigns
    WHERE (pending IS NOT NULL OR hasPendingChange)
      AND (? IS NULL OR (created,rowid) < (?,?))
    ORDER BY created DESC,rowid DESC LIMIT ?`)
    .bind(cursor ?? null,anchor?.created ?? null,anchor?.rowid ?? null,size+1)
    .all<PendingRow>()
  const campaigns = results.slice(0,size).map(({closedAsLost: at,...row}) =>
    ({...row,hasPendingChange:Boolean(row.hasPendingChange),...(at ? {closedAsLost:{at}} : {})}))
  return {selection:'pending',evidence:'retained',campaigns,nextCursor:results.length > size ? 'pending:'+campaigns.at(-1)!.id : null}
}

export async function insertCampaign(ctx: ToolContext, c: Pick<Campaign, 'id' | 'network' | 'source' | 'key' | 'spec' | 'status'>) {
  const at = new Date(ctx.now()).toISOString()
  const result = await prepareBearerWrite(ctx,`INSERT INTO trivet_campaigns(id,network,source,utm,spec,status,revision,pending,created,updated,actor,actor_id)
    SELECT ?,?,?,?,?,?,1,'create',?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM trivet_campaigns WHERE id=?) AND`,
    c.id, c.network, c.source, c.key, JSON.stringify(c.spec), c.status, at, at, ctx.actor.label, ctx.person.id, c.id).run()
  return result.meta.changes > 0
}

/** The network refused this purchase or it was never sent. A stop that a person asked for meanwhile goes with it: there is no ad to stop. */
export async function deleteCampaign(db: D1Database, id: string) {
  await db.batch([
    db.prepare(`DELETE FROM trivet_campaigns WHERE id=? AND network_id IS NULL`).bind(id),
    db.prepare(`DELETE FROM trivet_campaign_decisions WHERE campaign=?1 AND json_type(evidence,'$.stop')='object' AND NOT EXISTS(SELECT 1 FROM trivet_campaigns WHERE id=?1)`).bind(id),
  ])
}

// Persist the request before dispatch. A matching read can settle it while the
// response is in flight, including during the preflight for a second PATCH.
export async function beginChange(ctx: ToolContext, row: Campaign, patchId: string, change: PendingChange) {
  const result = await prepareBearerWrite(ctx,`UPDATE trivet_campaigns SET
    pending=coalesce(pending,'change'),
    observed=json_set(observed,'$.pendingChange',json(?),'$.patchId',?)
    WHERE id=? AND revision=? AND pending IS ? AND status!='stopped' AND pending IS NOT 'stop'
      AND observed IS ? AND json_extract(observed,'$.pendingChange') IS NULL AND`,
    JSON.stringify(change), patchId, row.id, row.revision, row.pending, row.observedJson).run()
  return result.meta.changes > 0
}

// Keep evidence on a lost answer. A refusal removes only this request's evidence.
export async function failChange(db: D1Database, id: string, patchId: string, refused: boolean) {
  await db.prepare(`UPDATE trivet_campaigns SET
    observed=CASE WHEN ? THEN json_remove(observed,'$.patchId','$.pendingChange') ELSE json_remove(observed,'$.patchId') END,
    pending=CASE WHEN ? AND pending='change' THEN NULL ELSE pending END
    WHERE id=? AND json_extract(observed,'$.patchId')=?`)
    .bind(Number(refused), Number(refused), id, patchId).run()
}

// Only canonical decimal counters have an order. Compare without rounding
// large versions or treating an arbitrary different identifier as newer.
const counter = /^(0|[1-9][0-9]*)$/
export function newer(version: string, baseline: string) {
  return counter.test(version) && counter.test(baseline) &&
    (version.length === baseline.length ? version > baseline : version.length > baseline.length)
}

export function observationIssue(row: Campaign, found: NetworkCampaign) {
  const prior = row.observed
  if ((row.networkId && found.id !== row.networkId) || found.currency !== row.spec.currency) return 'campaign_mismatch'
  if (!prior) return null
  if (found.version !== prior.version && !newer(found.version, prior.version))
    return newer(prior.version, found.version) ? 'stale_version' : 'unordered_version'
  if ((row.status === 'stopped' || prior.status === 'stopped') && found.status !== 'stopped') return 'stop_conflict'
  if (found.version === prior.version) {
    // Delivery can accumulate between configuration changes. A correction
    // or two different configurations at one counter need a new version.
    if (prior.uncertainty === 'version_conflict' || Object.keys(found).some(key => {
      const field = key as keyof NetworkCampaign
      if (field === 'review' && [found.review, prior.review].some(isWithheld)) return false
      return field !== 'spentMicros' && canonical(found[field]) !== canonical(prior[field])
    })) return 'version_conflict'
    if (found.spentMicros < prior.spentMicros) return 'spend_regression'
  }
  return null
}

// A read can race another read without moving the local revision. Compare
// the entire retained observation, including reservations, at commit.
const unchanged = 'WHERE id=? AND revision=? AND pending IS ? AND observed IS ?'
const baseline = (row: Campaign) => [row.id, row.revision, row.pending, row.observedJson]

export async function flagObservation(db: D1Database, row: Campaign, reason: string) {
  if (!row.observed || row.observed.uncertainty === 'version_conflict') return
  await db.prepare(`UPDATE trivet_campaigns SET observed=json_set(observed,'$.uncertainty',?) ${unchanged}`)
    .bind(reason, ...baseline(row)).run()
}

/** Save one coherent network snapshot and, only on confirmation, advance local intent. */
export async function observe(db: D1Database, row: Campaign, found: NetworkCampaign, at: string,
  intent: { spec?: CampaignSpec; status?: DesiredStatus; pending?: string | null }) {
  const prior = row.observed
  const pendingChange = intent.spec ? undefined : prior?.pendingChange
  const pending = intent.pending ?? (pendingChange ? 'change' : null)
  const snapshot: NetworkCampaign & PendingEvidence = {
    ...found,
    // The same note can come back after the connection was replaced and no longer be recognised.
    review: found.review !== null && prior && isWithheld(prior.review) && prior.version === found.version ? prior.review : found.review,
    uncertainty: undefined,
    pendingChange,
    patchId: pendingChange ? prior?.patchId : undefined,
    beforeStatusVersion: pending && pending !== 'change' && prior
      ? prior.beforeStatusVersion ?? prior.version : undefined,
  }
  // One network campaign belongs to one row here. A first answer that names another row's campaign confirms nothing.
  const result = await db.prepare(`UPDATE trivet_campaigns SET network_id=?, observed=?, observed_at=?, pending=?,
    spec=coalesce(?,spec), status=coalesce(?,status), revision=revision+?, updated=max(updated,?) ${unchanged}
    AND (network_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM trivet_campaigns other WHERE other.network_id=? AND other.source=trivet_campaigns.source))
    RETURNING ${columns}`)
    .bind(found.id, JSON.stringify(snapshot), at, pending, intent.spec ? JSON.stringify(intent.spec) : null,
      intent.status ?? null, Number(Boolean(intent.spec || intent.status)), at, ...baseline(row), found.id).first<Row>()
  return result && parse(result)
}

export async function markPending(db: D1Database, id: string, op: string, at: string, evidence: PendingEvidence) {
  // A late pause or resume cannot supersede Stop.
  await db.prepare(`UPDATE trivet_campaigns SET pending=?, updated=max(updated,?), observed=json_patch(observed,?)
    WHERE id=? AND status!='stopped' AND pending IS NOT 'stop' AND (?!='create' OR network_id IS NULL)`)
    .bind(op, at, JSON.stringify(evidence), id, op).run()
}

/** What an agent reads: Trivet's intent, the network's last answer and where they differ. */
export function view(c: Campaign, failure?: string) {
  const o = c.observed
  const uncertainty = failure ?? o?.uncertainty ?? null
  const effectiveCapMicros = o?.version && o.currency === c.spec.currency ? Math.min(o.capMicros, c.spec.capMicros) : null
  const effectiveHeadroomMicros = o && effectiveCapMicros !== null && !uncertainty && !c.pending
    ? Math.max(0, effectiveCapMicros - o.spentMicros) : null
  const settled = !o || o.status === c.status || (c.status === 'active' && o.status === 'in_review')
  const drift: string[] = o ? (['name', 'dailyBudgetMicros', 'capMicros', 'startDate', 'endDate', 'audience', 'creative'] as const)
    .filter(field => canonical(o[field]) !== canonical(c.spec[field])) : []
  if (!settled) drift.push('status')
  return {
    id: c.id, network: c.network, networkId: c.networkId, source: c.source, campaign: c.key,
    name: c.spec.name, currency: c.spec.currency, status: c.status, revision: c.revision, pending: c.pending,
    dailyBudgetMicros: c.spec.dailyBudgetMicros, capMicros: c.spec.capMicros,
    startDate: c.spec.startDate, endDate: c.spec.endDate, ended: pastEnd(c), audience: c.spec.audience, creative: c.spec.creative,
    network_state: o && { status: o.status, review: o.review, version: o.version, spentMicros: o.spentMicros,
      dailyBudgetMicros: o.dailyBudgetMicros, capMicros: o.capMicros, as_of: c.observedAt },
    pendingChange: o?.pendingChange ?? null,
    uncertainty, effectiveCapMicros, effectiveHeadroomMicros,
    headroomMicros: o?.capMicros === c.spec.capMicros ? effectiveHeadroomMicros : null,
    capReached: o && effectiveCapMicros !== null && !uncertainty && !c.pending ? o.spentMicros >= effectiveCapMicros : null,
    drift, created: c.created, updated: c.updated, actor: c.actor,
    ...(closedAsLost(c) ? {closedAsLost: {at: c.search!.closed, by: c.search!.by}} : {}),
    ...(foundAgain(c) ? {foundAgain: foundAgain(c)} : {}),
  }
}
