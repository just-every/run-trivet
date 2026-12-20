import type { ToolContext } from '../../modules/agent-door/index.ts'
import type { CampaignSpec, DesiredStatus, NetworkCampaign } from './network.ts'

export interface Campaign {
  id: string; network: string; networkId: string | null; source: string; key: string
  spec: CampaignSpec; status: DesiredStatus; revision: number
  /** The write whose outcome the network has not confirmed yet. */
  pending: string | null
  observed: (NetworkCampaign & { beforeStatusVersion?: string }) | null; observedAt: string | null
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
  intent: { spec?: CampaignSpec; status?: DesiredStatus; revision?: number; pending?: string } = {}, beforeRead?: Campaign) {
  // A read in flight must not resolve the same write twice or overwrite a newer intent.
  const previous = beforeRead?.observed
  const snapshot = intent.pending && previous
    ? {...observed, beforeStatusVersion: previous.beforeStatusVersion ?? previous.version}
    : observed
  const result = await db.prepare(`UPDATE trivet_campaigns SET network_id=?, observed=?, observed_at=?, pending=?,
    spec=coalesce(?,spec), status=coalesce(?,status), revision=coalesce(?,revision), updated=? WHERE id=?
    ${beforeRead ? 'AND revision=? AND pending IS ?' : ''}`)
    .bind(observed.id, JSON.stringify(snapshot), at, intent.pending ?? null, intent.spec ? JSON.stringify(intent.spec) : null,
      intent.status ?? null, intent.revision ?? null, at, id, ...(beforeRead ? [beforeRead.revision, beforeRead.pending] : [])).run()
  return result.meta.changes > 0
}

export async function markPending(db: D1Database, id: string, op: string, at: string, beforeStatusVersion?: string) {
  // A concurrent read may already have seen the write while its acknowledgement was in flight.
  await db.prepare(`UPDATE trivet_campaigns SET pending=?, updated=?,
    observed=CASE WHEN ? IS NULL THEN observed ELSE json_set(observed,'$.beforeStatusVersion',?) END WHERE id=?`)
    .bind(op, at, beforeStatusVersion ?? null, beforeStatusVersion ?? null, id).run()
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
    capReached: o ? o.spentMicros >= c.spec.capMicros : null,
    drift, created: c.created, updated: c.updated, actor: c.actor,
  }
}
