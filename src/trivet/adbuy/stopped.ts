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
/** The ads a person stopped that this purchase would start again: the same campaign tag, the same name or the same words for the same page. */
async function stoppedLike(db: D1Database, i: Copy) {
  const found: {stop: PersonStop; row: Campaign}[] = []
  for (const stop of await personStops(db)) {
    const row = await loadCampaign(db,stop.campaign)
    if (!row) continue
    const {creative} = row.spec, page = (url: string) => url.split(/[?#]/)[0]
    if (row.source === i.network.source && row.key === i.key || plain(row.spec.name) === plain(i.spec.name)
      || plain(creative.headline) === plain(i.spec.creative.headline) && plain(creative.body) === plain(i.spec.creative.body) && page(creative.destination) === page(i.spec.creative.destination)) found.push({stop,row})
  }
  return found
}

const asksForCopy = ({stop,row}: {stop: PersonStop; row: Campaign}) =>
  `The ${stop.role} told Trivet to stop the ad ${quote(row.spec.name)} on ${minute(stop.at)}. This request asks for a new copy of it.`
/** Whoever is asked for a yes to such a purchase reads that a person stopped the ad. The lines stay on the record of a
 * declined request, so they do not say what a yes does. */
export const stoppedLines = async (ctx: ToolContext, i: Intent) => i.op === 'create' ? (await stoppedLike(ctx.db,i)).map(asksForCopy) : []

/** Said beside the yes, and only as long as the request waits: whose yes buys the copy, and what became of the old ad.
 * `asked` holds the lines the request was made with. One made before the stop cannot buy the ad any more. */
export async function copyNeeds(db: D1Database, i: Copy, asked: string[]) {
  const found = await stoppedLike(db,i), late = found.find(like => !asked.includes(asksForCopy(like)))
  if (late) return [`The ${late.stop.role} told Trivet to stop the ad ${quote(late.row.spec.name)} on ${minute(late.stop.at)}, after this request was made. This request would buy a copy of it, so a yes ends it and buys nothing. The agent has to ask again.`]
  return found.flatMap(({stop,row}) => [
    ...(stop.again ? [] : [`Only a yes from ${stop.role === 'owner' ? 'the owner' : 'the person who stopped it, or from the owner,'} buys a new copy of ${quote(row.spec.name)}.`]),
    ...(confirmedStop(row) ? [] : [`The network has not confirmed that ${quote(row.spec.name)} is stopped. It may still be running, and then both ads cost money.`]),
  ])
}

/** Policy alone does not buy an ad again that a person stopped. Each stop that the purchase would undo needs a yes of its own. */
export async function needsNewYes(ctx: ToolContext, i: Extract<Intent, {op: 'create'}>) {
  for (const {stop,row} of await stoppedLike(ctx.db,i)) {
    if (stop.again) continue
    const yes = await ctx.db.prepare("SELECT 1 FROM oa_operators WHERE id IN (SELECT value FROM json_each(?)) AND status='active' AND (id=? OR role='owner')")
      .bind(JSON.stringify(ctx.approvers.map(person => person.id)),stop.byId).first()
    if (!yes) throw new ToolRefusal('stopped_by_person', `The ${stop.role} told Trivet to stop the ad ${quote(row.spec.name)} on ${minute(stop.at)}, and this would buy a copy of it. Nothing was bought. ${again(stop)}`,
      {stopped_campaign: row.id, stopped_by: stop.role, url: `${ctx.origin}/app?stop=${row.id}`,
        next: 'Tell the person why you want it to run again and give them the url. They can allow it there. Then send the purchase with a new idempotency_key.'})
  }
}
