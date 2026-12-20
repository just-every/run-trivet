import type { ToolContext } from '../../modules/agent-door/index.ts'
import type { CampaignSpec, DesiredStatus, NetworkCampaign } from './network.ts'

export interface PendingChange {
  expectedVersion: string
  set: Partial<CampaignSpec>
}

interface PendingEvidence {
  beforeStatusVersion?: string
  pendingChange?: PendingChange
  patchId?: string
}

export interface Campaign {
  id: string; network: string; networkId: string | null; source: string; key: string
  spec: CampaignSpec; status: DesiredStatus; revision: number
  /** The write whose outcome the network has not confirmed yet. */
  pending: string | null
  observed: (NetworkCampaign & PendingEvidence) | null; observedAt: string | null
  created: string; updated: string; actor: string
}
type Row = Omit<Campaign, 'spec' | 'observed' | 'key'> & { utm: string; spec: string; observed: string | null }

const columns = `id,network,network_id AS networkId,source,utm,spec,status,revision,pending,observed,observed_at AS observedAt,created,updated,actor`
const parse = ({ utm, spec, observed, ...row }: Row): Campaign =>
  ({ ...row, key: utm, spec: JSON.parse(spec), observed: observed ? JSON.parse(observed) : null })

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

export async function insertCampaign(ctx: ToolContext, c: Pick<Campaign, 'id' | 'network' | 'source' | 'key' | 'spec' | 'status'>) {
  const at = new Date(ctx.now()).toISOString()
  const result = await ctx.db.prepare(`INSERT INTO trivet_campaigns(id,network,source,utm,spec,status,revision,pending,created,updated,actor,actor_id)
    VALUES(?,?,?,?,?,?,1,'create',?,?,?,?) ON CONFLICT(id) DO NOTHING`)
    .bind(c.id, c.network, c.source, c.key, JSON.stringify(c.spec), c.status, at, at, ctx.actor.label, ctx.person.id).run()
  return result.meta.changes > 0
}

export async function deleteCampaign(db: D1Database, id: string) {
  await db.prepare(`DELETE FROM trivet_campaigns WHERE id=? AND network_id IS NULL`).bind(id).run()
}

// Persist the request before dispatch. A matching read can settle it while the
// response is in flight, including during the preflight for a second PATCH.
export async function beginChange(db: D1Database, row: Campaign, patchId: string, change: PendingChange) {
  const result = await db.prepare(`UPDATE trivet_campaigns SET
    pending=coalesce(pending,'change'),
    observed=json_set(observed,'$.pendingChange',json(?),'$.patchId',?)
    WHERE id=? AND revision=? AND pending IS ? AND status!='stopped' AND pending IS NOT 'stop'
      AND json_extract(observed,'$.pendingChange') IS NULL`)
    .bind(JSON.stringify(change), patchId, row.id, row.revision, row.pending).run()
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

/** Record what the network now holds. With a spec or status, Trivet's own intent moves too. */
export async function observe(db: D1Database, id: string, observed: NetworkCampaign, at: string,
  intent: { patchId?: string; spec?: CampaignSpec; status?: DesiredStatus; revision?: number; pending?: string } = {},
  beforeRead?: Campaign) {
  if (intent.status && !beforeRead) {
    // Decide at commit, since Stop or a change readback may have landed during the request.
    // Only Stop can supersede a pending Stop. Nothing supersedes a confirmed Stop.
    const result = await db.prepare(`UPDATE trivet_campaigns SET status=?, revision=revision+1,
      observed=json_set(?, '$.pendingChange', json_extract(observed, '$.pendingChange'),
        '$.patchId', json_extract(observed, '$.patchId'),
        '$.spentMicros', max(?,json_extract(observed,'$.spentMicros'))),
      pending=CASE WHEN json_extract(observed, '$.pendingChange') IS NOT NULL THEN 'change' END,
      observed_at=?, updated=? WHERE id=? AND status!='stopped' AND (pending IS NOT 'stop' OR ?='stopped')`)
      .bind(intent.status, JSON.stringify(observed), observed.spentMicros, at, at, id, intent.status).run()
    return result.meta.changes > 0
  }

  if (intent.spec && intent.patchId) {
    // Status writes can advance revision independently. Match the outstanding
    // PATCH itself and retain a later status or spend observation.
    const keep = "status='stopped' OR pending IS NOT 'change' OR json_extract(observed,'$.spentMicros') > ? OR json_extract(observed,'$.status') != ?"
    const result = await db.prepare(`UPDATE trivet_campaigns SET spec=?, revision=revision+1,
      observed=CASE WHEN ${keep} THEN json_remove(observed,'$.pendingChange','$.patchId') ELSE ? END,
      observed_at=CASE WHEN ${keep} THEN observed_at ELSE ? END,
      pending=CASE WHEN pending!='change' THEN pending END, updated=max(updated,?)
      WHERE id=? AND json_extract(observed,'$.patchId')=?`)
      .bind(JSON.stringify(intent.spec), observed.spentMicros, observed.status, JSON.stringify(observed),
        observed.spentMicros, observed.status, at, at, id, intent.patchId).run()
    return result.meta.changes > 0
  }

  const previous = beforeRead?.observed
  if (beforeRead?.status === 'stopped' && observed.status !== 'stopped') return false
  const snapshot = {
    ...observed,
    ...(intent.pending && intent.pending !== 'change' && previous
      ? {beforeStatusVersion: previous.beforeStatusVersion ?? previous.version} : {}),
  }
  // Carry the outstanding request until a matching read commits it.
  const change = intent.spec ? 'NULL' : "json_extract(observed, '$.pendingChange')"
  const patch = intent.spec ? 'NULL' : "json_extract(observed, '$.patchId')"
  const result = await db.prepare(`UPDATE trivet_campaigns SET network_id=?,
    observed=json_set(?, '$.pendingChange', ${change}, '$.patchId', ${patch}), observed_at=?,
    pending=coalesce(?, CASE WHEN ${change} IS NOT NULL THEN 'change' END),
    spec=coalesce(?,spec), status=coalesce(?,status), revision=coalesce(?,revision), updated=? WHERE id=?
    ${beforeRead ? "AND revision=? AND pending IS ? AND coalesce(json_extract(observed,'$.spentMicros'),0)<=?" : ''}
    ${intent.spec ? "AND json_extract(observed,'$.patchId') IS ?" : ''}`)
    .bind(observed.id, JSON.stringify(snapshot), at, intent.pending ?? null, intent.spec ? JSON.stringify(intent.spec) : null,
      intent.status ?? null, intent.revision ?? null, at, id, ...(beforeRead ? [beforeRead.revision, beforeRead.pending, observed.spentMicros] : []),
      ...(intent.spec ? [previous?.patchId ?? null] : [])).run()
  return result.meta.changes > 0
}

export async function markPending(db: D1Database, id: string, op: string, at: string, evidence: PendingEvidence) {
  // A late pause or resume cannot supersede Stop.
  await db.prepare(`UPDATE trivet_campaigns SET pending=?, updated=max(updated,?), observed=json_patch(observed,?)
    WHERE id=? AND status!='stopped' AND pending IS NOT 'stop'`)
    .bind(op, at, JSON.stringify(evidence), id).run()
}

/** What an agent reads: Trivet's intent, the network's last answer and where they differ. */
export function view(c: Campaign) {
  const o = c.observed
  const settled = !o || o.status === c.status || (c.status === 'active' && o.status === 'in_review')
  const drift: string[] = o ? (['name', 'dailyBudgetMicros', 'capMicros', 'endDate'] as const).filter(field => o[field] !== c.spec[field]) : []
  if (!settled) drift.push('status')
  return {
    id: c.id, network: c.network, networkId: c.networkId, source: c.source, campaign: c.key,
    name: c.spec.name, currency: c.spec.currency, status: c.status, revision: c.revision, pending: c.pending,
    dailyBudgetMicros: c.spec.dailyBudgetMicros, capMicros: c.spec.capMicros,
    startDate: c.spec.startDate, endDate: c.spec.endDate, audience: c.spec.audience, creative: c.spec.creative,
    network_state: o && { status: o.status, review: o.review, version: o.version, spentMicros: o.spentMicros,
      dailyBudgetMicros: o.dailyBudgetMicros, capMicros: o.capMicros, as_of: c.observedAt },
    pendingChange: o?.pendingChange ?? null,
    headroomMicros: o?.version && !c.pending && o.currency === c.spec.currency && o.capMicros === c.spec.capMicros
      ? Math.max(0, o.capMicros - o.spentMicros) : null,
    capReached: o ? o.spentMicros >= c.spec.capMicros : null,
    drift, created: c.created, updated: c.updated, actor: c.actor,
  }
}
