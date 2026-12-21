import { ToolRefusal, type AgentDoorOptions, type ToolContext } from '../../modules/agent-door/index.ts'
import { authenticate, type Admission } from '../../modules/agent-door/credentials.ts'
import { policyState } from '../../modules/agent-door/policy-store.ts'
import { checkApproval } from '../../modules/agent-door/saved-authority.ts'
import type { SavedApproval } from '../../modules/agent-door/approvals.ts'

// Search can outlive either the polling bearer or the original approval.
// Use the paired door's checks again without exposing credentials to the tool.
export async function checkGoogleReader(options: AgentDoorOptions, request: Request | undefined, ctx: ToolContext,
  scope: 'google:inspect' | 'google:inventory' = 'google:inspect') {
  const lost = () => new ToolRefusal('authority_changed','Check current inspection authority before reading again.')
  if (!request || ctx.door !== 'mcp') throw lost()
  const rt = {options,tools:options.tools,now:ctx.now}
  const state = await policyState(rt)
  const polling = new URL(request.url).pathname === '/mcp'
  if (polling) {
    const admission: Admission = {...state}
    const reader = await authenticate(options,request,state.business,admission)
    if (admission.policyBehind || reader?.source !== 'business' || !reader.scopes.includes(scope) ||
        reader.agent.id !== ctx.agent.id || reader.person.id !== ctx.person.id || reader.consent !== ctx.consent) throw lost()
  }
  if (!polling || ctx.approvers.length) {
    const row = await ctx.db.prepare(`SELECT id,saved FROM agent_door_approvals
      WHERE json_extract(saved,'$.decision_id')=? AND json_extract(saved,'$.tool')=?`)
      .bind(ctx.operationId,scope === 'google:inventory' ? 'trivet.campaign.google_inventory' : 'trivet.campaign.google_state').first<{id:string;saved:string}>()
    if (!row) throw lost()
    const saved: SavedApproval = JSON.parse(row.saved)
    if (!saved.businessAuthority) throw lost()
    await checkApproval(rt,{id:row.id,saved,seq:state.seq,reread:polling})
  }
}
