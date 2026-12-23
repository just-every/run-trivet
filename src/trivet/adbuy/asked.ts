import type { ToolContext } from '../../modules/agent-door/index.ts'
import { dates, monthLeft } from '../budget/month-left.ts'
import type { CampaignSpec } from './network.ts'
import { money, type Intent } from './review.ts'
import { allCampaigns, pastEnd, type Campaign } from './store.ts'

const mark = 'When asked · '

/**
 * Lines that say how things stood when a person was asked. The door ends a request when its page would now read otherwise.
 * That is right for what the yes does, and wrong for a figure that moves by itself: one read of the network would end the
 * request. So these lines are written once, with their time, and a waiting request keeps the ones it was asked with.
 * A request from before they existed has none and goes on without them.
 */
async function whenAsked(ctx: ToolContext, lines: () => Promise<string[]>) {
  const waiting = await ctx.db.prepare(`SELECT json_extract(saved,'$.summary.items') AS items FROM agent_door_approvals
    WHERE state IN ('pending','executing') AND json_extract(saved,'$.tool')='trivet.campaign.apply'
      AND coalesce(json_extract(saved,'$.principal.operationId'),json_extract(saved,'$.decision_id'))=?`).bind(ctx.operationId).first<{items: string|null}>()
  if (waiting) return (JSON.parse(waiting.items ?? '[]') as string[]).filter(line => line.startsWith(mark))
  const found = await lines()
  return found.length ? [`${mark}${minute(new Date(ctx.now()).toISOString())}. These figures stay as they were then.`,...found.map(line => mark+line)] : []
}

const minute = (iso: string) => iso.slice(0,16).replace('T',' ')+' UTC'

/** The month's money for a purchase or a higher cap, from saved records alone. What nobody recorded is said to be not recorded. */
async function monthLines(ctx: ToolContext, {currency, startDate}: CampaignSpec, newMicros: number, freed = 0) {
  // An advert that starts in a later month takes from the money of that month.
  const from = Math.max(ctx.now(),startDate ? Date.parse(startDate) : 0), month = new Date(from).toISOString().slice(0,7)
  const plain = (micros: number) => (micros < 0 ? 'minus ' : '')+money(Math.abs(micros),currency)
  const found = await monthLeft(ctx.db,await allCampaigns(ctx.db),from), left = found?.currency === currency ? found : null
  const known = left && left.limitMicros !== undefined
  const exact = typeof left?.leftMicros === 'number'
  const least = left && 'leftAtLeastMicros' in left && typeof left.leftAtLeastMicros === 'number' ? left.leftAtLeastMicros : null
  const before = exact ? left!.leftMicros! : least
  return [
    `Limit for ${month} · ${known ? plain(left.limitMicros!) : 'not recorded'}`,
    `Already spent or promised outside Trivet · ${left ? `${plain(left.spentMicros)} spent and ${plain(left.promisedMicros)} promised, as told through ${left.through}` : 'not recorded'}`,
    ...(left ? [`Already committed to ads bought here · ${left.committedHereMicros === null
      ? 'not known by month, because some began before it' : plain(left.committedHereMicros)}`] : []),
    ...(left?.closedAsLost ? [`Not counted · ${left.closedAsLost.length} ${left.closedAsLost.length === 1 ? 'purchase' : 'purchases'} closed as lost. The cap counts again if one turns up.`] : []),
    `Left after a yes · ${known && before !== null ? `${exact ? '' : 'at least '}${plain(before-newMicros-freed)}, counting all of the new ${plain(newMicros)}${
      freed ? ` and ${plain(freed)} that its end had freed` : ''}. Other requests that wait are not counted.`
      : 'not known without a recorded limit'}`,
  ]
}

const lastSpend = ({observed, observedAt, spec}: Campaign) => 'Last read spend · '+(observed && observedAt
  ? `${money(observed.spentMicros,spec.currency)}, read ${minute(observedAt)}` : 'unknown')

/** What the page adds for whoever decides on new money or on a later last day. */
export async function figures(i: Intent, ctx: ToolContext) {
  if (i.op === 'create') return whenAsked(ctx,() => monthLines(ctx,i.spec,i.spec.capMicros))
  if (i.op !== 'change') return []
  const {row,next} = i, increase = next.capMicros-row.spec.capMicros
  const longer = row.spec.endDate !== null && (next.endDate === null || next.endDate > row.spec.endDate)
  // An ended campaign counts only what it had spent, or nothing in a later month. Running on puts the rest of its cap back.
  const today = new Date(ctx.now()).toISOString().slice(0,10), {until} = dates(row)
  const over = !row.pending && pastEnd(row) || until !== null && until < today.slice(0,8)+'01'
  const freed = over && longer && (next.endDate === null || next.endDate >= today) ? Math.max(0,row.spec.capMicros-(row.observed?.spentMicros ?? 0)) : 0
  return longer || increase > 0 ? whenAsked(ctx,async () => [lastSpend(row),
    ...(increase > 0 ? await monthLines(ctx,{...next,startDate:null},increase,freed) : [])]) : []
}
