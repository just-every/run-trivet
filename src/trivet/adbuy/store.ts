import type { ToolContext } from '../../modules/agent-door/index.ts'
import type { CampaignSpec, DesiredStatus, NetworkCampaign } from './network.ts'

export interface PendingChange {
  expectedVersion: string
  set: Partial<CampaignSpec>
}

interface PendingEvidence {
  beforeStatusVersion?: string
  pendingChange?: PendingChange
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

export async function listCampaigns(db: D1Database, id?: string) {
  const query = id ? db.prepare(`SELECT ${columns} FROM trivet_campaigns WHERE id=?`).bind(id)
    : db.prepare(`SELECT ${columns} FROM trivet_campaigns ORDER BY created DESC, rowid DESC LIMIT 500`)
  return (await query.all<Row>()).results.map(parse)
}

export async function insertCampaign(ctx: ToolContext, c: Pick<Campaign, 'id' | 'network' | 'source' | 'key' | 'spec' | 'status'>) {
  const at = new Date(ctx.now()).toISOString()
  await ctx.db.prepare(`INSERT INTO trivet_campaigns(id,network,source,utm,spec,status,revision,pending,created,updated,actor,actor_id)
    VALUES(?,?,?,?,?,?,1,'create',?,?,?,?) ON CONFLICT(id) DO NOTHING`)
    .bind(c.id, c.network, c.source, c.key, JSON.stringify(c.spec), c.status, at, at, ctx.actor.label, ctx.person.id).run()
}

export async function deleteCampaign(db: D1Database, id: string) {
  await db.prepare(`DELETE FROM trivet_campaigns WHERE id=? AND network_id IS NULL`).bind(id).run()
}

/** Record what the network now holds. With a spec or status, Trivet's own intent moves too. */
export async function observe(db: D1Database, id: string, observed: NetworkCampaign, at: string,
  intent: { spec?: CampaignSpec; status?: DesiredStatus; revision?: number; pending?: string } = {},
  beforeRead?: Campaign) {
  if (intent.status && !beforeRead) {
    // Decide at commit, since Stop or a change readback may have landed during the request.
    // Only Stop can supersede a pending Stop. Nothing supersedes a confirmed Stop.
    const result = await db.prepare(`UPDATE trivet_campaigns SET status=?, revision=revision+1,
      observed=json_set(?, '$.pendingChange', json_extract(observed, '$.pendingChange')),
      pending=CASE WHEN json_extract(observed, '$.pendingChange') IS NOT NULL THEN 'change' END,
      observed_at=?, updated=? WHERE id=? AND status!='stopped' AND (pending IS NOT 'stop' OR ?='stopped')`)
      .bind(intent.status, JSON.stringify(observed), at, at, id, intent.status).run()
    return result.meta.changes > 0
  }

  if (intent.spec && !beforeRead) {
    // A PATCH can have applied before Stop. Commit the spec once, keeping Stop's
    // observation (or its pending evidence) instead of the earlier PATCH snapshot.
    const stopping = "status='stopped' OR pending IS 'stop'"
    const result = await db.prepare(`UPDATE trivet_campaigns SET spec=?, revision=revision+1,
      observed=CASE WHEN ${stopping} THEN observed ELSE ? END,
      observed_at=CASE WHEN ${stopping} THEN observed_at ELSE ? END,
      pending=CASE WHEN pending='stop' THEN pending END, updated=max(updated,?) WHERE id=?`)
      .bind(JSON.stringify(intent.spec), JSON.stringify(observed), at, at, id).run()
    return result.meta.changes > 0
  }

  const previous = beforeRead?.observed
  const snapshot = {
    ...observed,
    ...(intent.pending && intent.pending !== 'change' && previous
      ? {beforeStatusVersion: previous.beforeStatusVersion ?? previous.version} : {}),
  }
  // A lost PATCH can add evidence during Stop readback without changing the revision
  // or pending operation. Carry the stored evidence until a matching read commits it.
  const change = intent.spec ? 'NULL' : "json_extract(observed, '$.pendingChange')"
  const result = await db.prepare(`UPDATE trivet_campaigns SET network_id=?,
    observed=json_set(?, '$.pendingChange', ${change}), observed_at=?,
    pending=coalesce(?, CASE WHEN ${change} IS NOT NULL THEN 'change' END),
    spec=coalesce(?,spec), status=coalesce(?,status), revision=coalesce(?,revision), updated=? WHERE id=?
    ${beforeRead ? 'AND revision=? AND pending IS ?' : ''}`)
    .bind(observed.id, JSON.stringify(snapshot), at, intent.pending ?? null, intent.spec ? JSON.stringify(intent.spec) : null,
      intent.status ?? null, intent.revision ?? null, at, id, ...(beforeRead ? [beforeRead.revision, beforeRead.pending] : [])).run()
  return result.meta.changes > 0
}

export async function markPending(db: D1Database, id: string, op: string, at: string, evidence: PendingEvidence) {
  // A lost change still needs readback after Stop. A late pause or resume does not.
  await db.prepare(`UPDATE trivet_campaigns SET pending=CASE WHEN pending='stop' THEN pending ELSE ? END,
    updated=max(updated,?), observed=json_patch(observed,?) WHERE id=?
    AND (?='change' OR (status!='stopped' AND pending IS NOT 'stop'))`)
    .bind(op, at, JSON.stringify(evidence), id, op).run()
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
