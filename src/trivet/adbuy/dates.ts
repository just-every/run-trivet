import { ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import type { Bindings } from '../../auth.server'
import { operatorMail } from '../../mail.server.mjs'
import { escape } from '../close/format.ts'
import type { CampaignSpec } from './network.ts'
import { quote, type Intent } from './review.ts'
import { loadCampaign } from './store.ts'

// A request to buy or extend an ad is of use only as long as the ad can still run. The door ends a request after the wait
// that company policy sets, which can be weeks later. So Trivet ends its own ad requests once the ad's last day is over.
// Network days are UTC. A yes given on the last day counts, also when it is carried out a moment later.

const tool = 'trivet.campaign.apply'
const waiting = `state='pending' AND json_extract(saved,'$.tool')='${tool}' AND json_type(saved,'$.args')='object' AND json_extract(saved,'$.withdrawn') IS NULL`
const dayOf = (at: number) => new Date(at).toISOString().slice(0,10)

type Asked = {op?: string; campaign?: {name?: string; startDate?: string | null; endDate?: string | null}; id?: string; set?: Partial<CampaignSpec>}
/** The last day of an ad that a request buys or extends. Null for any other request, and without a last day. */
function lastDay({op, spec, set = {}, next}: {op: string; spec?: CampaignSpec; set?: Partial<CampaignSpec>; next: {endDate?: string | null}}) {
  const end = next.endDate ?? null
  if (op === 'create') return end
  if (op !== 'change' || !spec) return null
  return set.endDate && spec.endDate !== null && set.endDate > spec.endDate ? end : null
}

const over = (name: string, op: string, end: string) => ({
  message: `The last day of the ad ${quote(name)} was ${end} (UTC), and it is over. ${op === 'create' ? 'Nothing was bought.' : 'Nothing was changed.'}`,
  fields: {last_day: end, next: 'If it is still wanted, ask again with new dates and a new idempotency_key. Tell the person you work for that this request has ended.'},
})

/** End every waiting ad request whose last day is over. The person's page and the agent's next call then say why. */
export async function endPassed(db: D1Database, now: number) {
  const today = dayOf(now)
  const {results} = await db.prepare(`SELECT id,json_extract(saved,'$.args') AS args FROM agent_door_approvals WHERE ${waiting}`).all<{id: string; args: string}>()
  for (const {id,args} of results) {
    const asked = JSON.parse(args) as Asked, row = asked.op === 'change' && asked.id ? await loadCampaign(db,asked.id) : null
    const end = lastDay({op:asked.op ?? '',spec:row?.spec,set:asked.set,next:asked.op === 'create' ? asked.campaign ?? {} : {...row?.spec,...asked.set}})
    if (!end || end >= today) continue
    const {message,fields} = over((asked.campaign?.name ?? row?.spec.name ?? '').trim(),asked.op!,end)
    // Setting the reason closes the request and the agent's saved call in the same write. A yes that came first has moved it on, and it stays.
    await db.prepare(`UPDATE agent_door_approvals SET saved=json_set(saved,'$.result.message',?,'$.result.fields',json(?),'$.ended',json(?),'$.withdrawn','last_day_passed') WHERE id=? AND ${waiting}`)
      .bind(message,JSON.stringify(fields),JSON.stringify({at:new Date(now).toISOString()}),id).run()
  }
}

/** At the yes, and when the agent asks again after a waiting request: nothing is carried out for an ad whose last day is over, unless
 * the yes came in time. Where company policy lets an agent act alone nobody waited, and nothing changes. */
export async function refusePassed(ctx: ToolContext, i: Intent) {
  if (i.op !== 'create' && i.op !== 'change') return
  const end = i.op === 'create' ? lastDay({op:i.op,next:i.spec}) : lastDay({op:i.op,spec:i.row.spec,set:i.set,next:i.next})
  if (!end || end >= dayOf(ctx.now())) return
  const request = await ctx.db.prepare(`SELECT state,json_extract(approvals,'$[#-1].at') AS yes FROM agent_door_approvals
    WHERE json_extract(saved,'$.tool')='${tool}' AND coalesce(json_extract(saved,'$.principal.operationId'),json_extract(saved,'$.decision_id'))=?`)
    .bind(ctx.operationId).first<{state: string; yes: string | null}>()
  // An answered request keeps its own answer.
  if (request?.state === 'pending') await endPassed(ctx.db,ctx.now())
  else if (request?.state !== 'executing' || request.yes && request.yes.slice(0,10) <= end) return
  const {message,fields} = over(i.op === 'create' ? i.spec.name : i.row.spec.name,i.op,end)
  throw new ToolRefusal('last_day_passed',message,fields)
}

const ended = `json_extract(saved,'$.withdrawn')='last_day_passed' AND json_extract(saved,'$.ended.at')>?`
const message = `json_extract(result,'$.message') AS message`

/** One mail to the owner for each request that ended this way. */
export async function tellEnded(env: Bindings, now: number) {
  const sender = operatorMail(env)
  if (!sender || !env.MAIL_FROM) return
  const owner = await env.DB.prepare("SELECT email FROM oa_operators WHERE role='owner' AND status='active'").first<{email: string}>()
  if (!owner) return
  const {results} = await env.DB.prepare(`SELECT id,${message} FROM agent_door_approvals WHERE ${ended} AND json_extract(saved,'$.ended.told') IS NULL LIMIT 20`)
    .bind(new Date(now-7*864e5).toISOString()).all<{id: string; message: string | null}>()
  for (const {id,message} of results) {
    if (!message) continue
    const link = `${env.AUTH_ORIGIN}/agents/approvals/${id}`
    const says = ['A request to buy or change an ad has ended without your answer.',message,'You do not have to do anything. If you still want the ad, tell your agent to ask again with new dates.']
    let result
    try {
      result = await sender.send({deliveryId:'trivet-ended-'+id,from:env.MAIL_FROM,to:[owner.email],subject:'A request for an ad has ended',
        text:[...says,link].join('\n\n'),html:says.map(line => `<p>${escape(line)}</p>`).join('')+`<p><a href="${escape(link)}">Open the request</a></p>`,
        headers:{'Auto-Submitted':'auto-generated'}})
    } catch { return }
    if (result?.status === 'accepted') await env.DB.prepare(`UPDATE agent_door_approvals SET saved=json_set(saved,'$.ended.told',?) WHERE id=?`).bind(new Date(now).toISOString(),id).run()
  }
}

/** For the page that lists what waits: the requests of the last week that ended with their date. */
export async function endedLately(db: D1Database, now: number) {
  return (await db.prepare(`SELECT id,${message} FROM agent_door_approvals WHERE ${ended} ORDER BY json_extract(saved,'$.ended.at') DESC LIMIT 5`)
    .bind(new Date(now-7*864e5).toISOString()).all<{id: string; message: string | null}>()).results.filter(row => row.message)
}

/** Said beside the yes, and not in the request itself, whose words may not change while it waits: the first day is already over. */
export async function startPassed(db: D1Database, id: string, now: number) {
  const row = await db.prepare(`SELECT json_extract(saved,'$.args') AS args FROM agent_door_approvals WHERE id=? AND ${waiting}`).bind(id).first<{args: string}>()
  const {op,campaign} = row ? JSON.parse(row.args) as Asked : {}, today = dayOf(now)
  const start = campaign?.startDate, end = campaign?.endDate
  if (op !== 'create' || !start || start >= today) return null
  const left = end ? (Date.parse(end)-Date.parse(today))/864e5+1 : null
  return `This ad was to start on ${start}. That day has passed. A yes now buys it with the dates as asked${end ? `, so it can still run ${left === 1 ? 'today only' : `for ${left} days, through ${end}`} (UTC)` : ''}. For other dates, decline and tell the agent.`
}
