import { ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { quote, type Intent } from './review.ts'
import { confirmedStop, personStops, type PersonStop } from './stop.ts'
import { loadCampaign, type Campaign } from './store.ts'

// What an agent is told about an ad that a person stopped, and what it takes to buy that ad again.

const minute = (iso: string) => iso.slice(0,16).replace('T',' ')+' UTC'
const again = (stop: PersonStop) => stop.again ? `A person allowed it to be bought again (${stop.again.role}, ${minute(stop.again.at)}). That is a new purchase under company policy.`
  : `Starting it again needs a new yes from the person who stopped it or the owner.`
const says = (stop: PersonStop, row: Campaign) => `The ${stop.role} told Trivet to stop this ad on ${minute(stop.at)}. ${confirmedStop(row) ? 'The network has stopped it.'
  : 'The network has not confirmed it yet, so it may still be running. Trivet tries again every hour.'}`

/** For a read: which of these ads a person stopped, who by role, and what starting again needs. */
export async function stoppedByPerson(ctx: ToolContext, ids: string[]) {
  const found = []
  for (const stop of await personStops(ctx.db,ids)) {
    const row = (await loadCampaign(ctx.db,stop.campaign))!
    found.push({id: stop.campaign, name: row.spec.name, role: stop.role, at: stop.at, confirmed: confirmedStop(row), allowedAgain: stop.again?.at ?? null,
      says: `${says(stop,row)} ${again(stop)}`, url: `${ctx.origin}/app?stop=${stop.campaign}`})
  }
  return found
}

/** Any other operation on an ad that a person stopped, also before the network has answered. */
export async function refuseStopped(ctx: ToolContext, row: Campaign) {
  const [stop] = await personStops(ctx.db,[row.id])
  if (stop) throw new ToolRefusal(confirmedStop(row) ? 'campaign_stopped' : 'campaign_unconfirmed', says(stop,row),
    {stopped_by: stop.role, next: `Leave Stop in place. ${again(stop)}`})
}

/** The parts of a purchase that tell whether it is a copy. */
type Copy = Pick<Extract<Intent, {op: 'create'}>, 'key' | 'spec'> & {network: {source: string}}
const plain = (text: string) => text.trim().replace(/\s+/g,' ').toLowerCase()
/** An ad a person stopped that this purchase would start again: the same campaign tag, the same name or the same words for the same page. */
async function stoppedLike(db: D1Database, i: Copy) {
  for (const stop of await personStops(db)) {
    const row = await loadCampaign(db,stop.campaign)
    if (!row) continue
    const {creative} = row.spec, page = (url: string) => url.split(/[?#]/)[0]
    if (row.source === i.network.source && row.key === i.key || plain(row.spec.name) === plain(i.spec.name)
      || plain(creative.headline) === plain(i.spec.creative.headline) && plain(creative.body) === plain(i.spec.creative.body) && page(creative.destination) === page(i.spec.creative.destination)) return {stop,row}
  }
  return null
}

/** Whoever is asked for a yes to such a purchase reads that a person stopped the ad. The line stays on the record of a
 * declined request, so it does not say what a yes does. */
export async function stoppedLine(ctx: ToolContext, i: Intent) {
  const like = i.op === 'create' ? await stoppedLike(ctx.db,i) : null
  return like ? [`The ${like.stop.role} stopped the ad ${quote(like.row.spec.name)} on ${minute(like.stop.at)}. This request asks for a new copy of it. The old one stays stopped.`] : []
}

/** Said beside the yes, and only as long as the request waits: whose yes buys the copy. */
export async function copyNeeds(db: D1Database, i: Copy) {
  const like = await stoppedLike(db,i)
  return like && !like.stop.again ? `The ${like.stop.role} stopped this ad on ${minute(like.stop.at)}. Only a yes from ${
    like.stop.role === 'owner' ? 'the owner' : 'the person who stopped it, or from the owner,'} buys a new copy.` : null
}

/** Policy alone does not buy an ad again that a person stopped. */
export async function needsNewYes(ctx: ToolContext, i: Extract<Intent, {op: 'create'}>) {
  const like = await stoppedLike(ctx.db,i)
  if (!like || like.stop.again) return
  const yes = await ctx.db.prepare("SELECT 1 FROM oa_operators WHERE id IN (SELECT value FROM json_each(?)) AND status='active' AND (id=? OR role='owner')")
    .bind(JSON.stringify(ctx.approvers.map(person => person.id)),like.stop.byId).first()
  if (!yes) throw new ToolRefusal('stopped_by_person', `The ${like.stop.role} stopped this ad on ${minute(like.stop.at)}. Nothing was bought. ${again(like.stop)}`,
    {stopped_campaign: like.row.id, stopped_by: like.stop.role, url: `${ctx.origin}/app?stop=${like.row.id}`,
      next: 'Tell the person why you want it to run again and give them the url. They can allow it there. Then send the purchase with a new idempotency_key.'})
}
