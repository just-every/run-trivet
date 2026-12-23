import { ToolRefusal, type AgentDoorOptions, type ToolContext } from '../../modules/agent-door/index.ts'
import { authenticate, type Admission } from '../../modules/agent-door/credentials.ts'
import { policyState } from '../../modules/agent-door/policy-store.ts'
import { checkApproval } from '../../modules/agent-door/saved-authority.ts'
import type { SavedApproval } from '../../modules/agent-door/approvals.ts'

const tools = {
  'campaigns:read':'trivet.campaign.read',
  'google:inventory':'trivet.campaign.google_inventory',
  'google:inspect':'trivet.campaign.google_state',
}

// Search can outlive either the polling bearer or the original approval.
// Use the paired door's checks again without exposing credentials to the tool.
export async function checkGoogleReader(options: AgentDoorOptions, request: Request | undefined, ctx: ToolContext,
  scope: keyof typeof tools = 'google:inspect', tool = tools[scope]) {
  const lost = () => new ToolRefusal('authority_changed','Check current Google read authority before reading again.')
  // Local campaign readers retain the existing local/installer admission checks.
  if (scope === 'campaigns:read' && !ctx.consent) return
  if (!request || ctx.door !== 'mcp') throw lost()
  const rt = {options,tools:options.tools,now:ctx.now}
  const state = await policyState(rt)
  const polling = new URL(request.url).pathname === '/mcp'
  if (polling) {
    const admission: Admission = {...state}
    const reader = await authenticate(options,request,state.business,admission)
    // A person can answer long after the bearer that asked has expired, so an approved read is collected by a
    // later bearer with a consent of its own. An immediate read keeps the consent it was admitted with.
    if (admission.policyBehind || reader?.source !== 'business' || !reader.scopes.includes(scope) ||
        reader.agent.id !== ctx.agent.id || reader.person.id !== ctx.person.id ||
        (ctx.approvers.length ? state.revoked.consents.includes(reader.consent!) : reader.consent !== ctx.consent)) throw lost()
  }
  if (!polling || ctx.approvers.length) {
    const row = await ctx.db.prepare(`SELECT id,saved FROM agent_door_approvals
      WHERE json_extract(saved,'$.decision_id')=? AND json_extract(saved,'$.tool')=?`)
      .bind(ctx.operationId,tool).first<{id:string;saved:string}>()
    if (!row) throw lost()
    const saved: SavedApproval = JSON.parse(row.saved)
    if (!saved.businessAuthority) throw lost()
    await checkApproval(rt,{id:row.id,saved,seq:state.seq,revision:state.revision,reread:polling})
  }
}
