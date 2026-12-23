import { ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'

// An agent takes back its own ad request while it waits. The owner then no longer has to answer it.

interface Request { state: string; name: string | null; withdrawn: string | null }
const own = `json_extract(saved,'$.tool')='trivet.campaign.apply' AND json_extract(saved,'$.principal.agent.id')=? AND json_extract(saved,'$.principal.person.id')=?`

/** The agent's own request, whatever became of it. Another agent's reads as unknown. */
async function request(ctx: ToolContext, id: unknown) {
  if (typeof id !== 'string') throw new ToolRefusal('invalid_arguments', 'take_back needs request, the approval id of the waiting request.', {field: 'request'})
  const row = await ctx.db.prepare(`SELECT state,json_extract(saved,'$.summary.target.name') AS name,json_extract(saved,'$.withdrawn') AS withdrawn FROM agent_door_approvals WHERE id=? AND ${own}`)
    .bind(id,ctx.agent.id,ctx.person.id).first<Request>()
  if (!row) throw new ToolRefusal('unknown_request', 'You have no ad request with this id.', {next: 'Use approval.id from the answer that said approval_required.'})
  return {id,...row}
}

const late = (state: string) => new ToolRefusal('request_answered', state === 'executed' || state === 'executing' || state === 'uncertain'
  ? 'A person has already said yes to this request, so it cannot be taken back.' : 'This request is already closed.',
{next: 'Repeat the original call with its own idempotency_key to read the answer. To end an ad that was bought, use op stop with its id.'})

export async function takeBackSummary(ctx: ToolContext, id: unknown) {
  const row = await request(ctx,id)
  if (row.state !== 'pending' && row.withdrawn !== 'taken_back') throw late(row.state)
  return {target: {id: row.id, name: 'Take back an ad request'}, items: [...(row.name ? [row.name] : []), 'The request closes without an answer. Nothing is bought, changed or stopped.']}
}

export async function takeBack(ctx: ToolContext, id: unknown) {
  const row = await request(ctx,id)
  const answer = {state: 'taken_back', providerWrites: 0, request: row.id, next: 'Nothing was bought or changed. Send a new request with a new idempotency_key if you want something else.'}
  if (row.withdrawn === 'taken_back') return answer
  // One write closes the request, if nobody has answered it. A yes that came first has moved it on.
  await ctx.db.prepare(`UPDATE agent_door_approvals SET saved=json_set(saved,'$.result.message',?,'$.result.fields',json(?),'$.withdrawn','taken_back')
    WHERE id=? AND state='pending' AND json_extract(saved,'$.withdrawn') IS NULL AND ${own}`)
    .bind('The agent took this request back before anyone answered it. Nothing was bought or changed.',JSON.stringify({next: 'You took this request back. Use a new idempotency_key for a new one.'}),row.id,ctx.agent.id,ctx.person.id).run()
  const latest = await request(ctx,id)
  if (latest.withdrawn !== 'taken_back') throw late(latest.state)
  return answer
}
