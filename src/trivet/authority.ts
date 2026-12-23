import { runningPair } from '../modules/agent-door/pairing.ts'
import { ToolRefusal, type ToolContext } from '../modules/agent-door/index.ts'
import { SourceError } from './source-error.ts'

type Sponsor = {active:boolean;role:string}

export function canUseTrivet(person: Sponsor) {
  return person.active && ['owner','admin'].includes(person.role)
}

export function permit(person: Sponsor) {
  if (!canUseTrivet(person)) throw new ToolRefusal('forbidden','Only an active Trivet owner or admin can use this tool, and the person this agent acts for is not one.')
}

/** Parser exceptions can quote private source values. Only send a message known to quote none, and the trusted field name. */
export function invalid(error: unknown, field?: string) {
  const known = error instanceof SourceError ? error.source : field
  const plain = error instanceof Error && (error as {plain?: boolean}).plain
  return new ToolRefusal('invalid_arguments',plain ? error.message : 'Check the supplied data against the tool schema and source format.',
    known ? {field:known} : {})
}

export const facts = (count: number) => [{class:'sensitive' as const,facts:{kind:'personal',measure:count}}]

// Admission covers the tool call. Recheck during pagination and before returning data.
export async function campaignAuthority(ctx: ToolContext) {
  // An installer's grant and a key the owner made share one table. An own key also ends when its maker's access changes.
  const [, kind, grant] = ctx.clientId?.match(/^(installer-grant|own-key):(.+)$/) ?? []
  const state = await ctx.db.prepare(`SELECT s.local_revision, json_extract(s.envelope,'$.seq') AS seq
    FROM agent_door_state s JOIN agent_door_agents a ON a.id=? JOIN oa_operators o ON o.id=a.sponsor
    WHERE s.id=1 AND a.revoked=0 AND o.id=? AND o.status='active' AND o.role IN ('owner','admin')
      AND (? IS NULL OR EXISTS(SELECT 1 FROM agent_door_installer_grants g
        WHERE g.id=? AND g.agent=a.id AND g.sponsor=o.id AND g.revoked_at IS NULL AND g.expires_at>?
          AND (?='installer-grant' OR g.kid=CAST(o.version AS TEXT))))
      AND s.local_paused=0 AND (s.envelope IS NULL OR (
        json_extract(s.envelope,'$.paused')=0 AND json_extract(s.envelope,'$.exp')>unixepoch()
        AND ${runningPair}
        AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=a.id)
        AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?)))`)
    .bind(ctx.agent.id, ctx.person.id, grant ?? null, grant ?? null, ctx.now(), kind ?? null, ctx.consent ?? null).first()
  return state ? JSON.stringify(state) : null
}
