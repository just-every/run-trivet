import type { Bindings } from '../../auth.server'
import { operatorMail } from '../../mail.server.mjs'
import { escape } from '../close/format.ts'
import { NetworkFailure, type AdNetwork } from './network.ts'
import { adNetwork } from './providers.ts'
import { money, quote } from './review.ts'
import { confirmedStop } from './stop.ts'
import { closedAsLost, loadCampaign, observationIssue, observe, type Campaign } from './store.ts'

// A purchase whose answer was lost, and which the network does not know either. It can be closed after a day of lookups
// that found nothing. Trivet goes on looking, and counts it again as soon as the network names it.

const day = 864e5
/** From when a purchase can be closed, or null as long as no lookup has come back empty. */
export const closeFrom = ({search}: Campaign) => search ? new Date(Date.parse(search.first)+day).toISOString() : null

/** Why this purchase cannot be closed now, or null if it can. */
export function notClosable(row: Campaign, at: string) {
  if (row.networkId || row.pending !== 'create') return 'The network has answered for this campaign, so it is not lost. Use op stop to end it.'
  if (row.search?.found) return 'The network has named a campaign for this purchase, so it is not lost. Ask the broker about it.'
  const from = closeFrom(row)
  return !from ? 'No lookup has come back empty yet. Trivet looks every hour, and each read of the id looks too.'
    : at < from ? 'A purchase can be closed after a day of lookups that found nothing.' : null
}

/** Only an answer that names no campaign counts. A lookup that failed says nothing. */
export async function noteEmpty(db: D1Database, id: string, at: string) {
  await db.prepare(`INSERT INTO trivet_lost_purchases(campaign,first_empty,last_empty,lookups)
    SELECT id,?,?,1 FROM trivet_campaigns WHERE id=? AND network_id IS NULL AND pending='create'
    ON CONFLICT(campaign) DO UPDATE SET last_empty=max(last_empty,excluded.last_empty),lookups=lookups+1`).bind(at,at,id).run()
}
/** The network knows the purchase, even if its answer conflicts with what was asked for or cannot be used. From here on it
 * counts, also if the very first lookup says so. The table needs a first empty lookup, which nobody reads once it is found. */
export async function noteFound(db: D1Database, id: string, at: string) {
  await db.prepare(`INSERT INTO trivet_lost_purchases(campaign,first_empty,last_empty,lookups,found_at)
    SELECT id,?1,?1,1,?1 FROM trivet_campaigns WHERE id=?2 AND network_id IS NULL AND pending='create'
    ON CONFLICT(campaign) DO UPDATE SET found_at=coalesce(found_at,excluded.found_at)`).bind(at,id).run()
}

/** One lookup by the purchase's own request ID, which is saved. It never sends the purchase again. */
export async function lookFor(db: D1Database, network: AdNetwork, row: Campaign, at: string) {
  let found
  try { found = await network.find(row.id) }
  catch (error) {
    if (!(error instanceof NetworkFailure && error.details.named)) throw error
    await noteFound(db,row.id,at)
    return true
  }
  if (!found) { await noteEmpty(db,row.id,at); return false }
  await noteFound(db,row.id,at)
  const latest = await loadCampaign(db,row.id)
  if (latest && !latest.networkId && !observationIssue(latest,found)) await observe(db,latest,found,at,{})
  return true
}

/** Ends with WHERE conditions, so that a caller can add its own authority. The day is checked again as it is written. */
export const closing = {
  sql:`UPDATE trivet_lost_purchases SET closed_at=?,closed_by=?,closed_by_id=? WHERE campaign=? AND closed_at IS NULL AND found_at IS NULL AND first_empty<=?
    AND EXISTS(SELECT 1 FROM trivet_campaigns WHERE id=campaign AND network_id IS NULL AND pending='create') AND`,
  values:(row: Campaign, by: {id: string; label: string}, at: string) => [at,by.label,by.id,row.id,new Date(Date.parse(at)-day).toISOString()],
}

/** A person's own press on the Campaigns page. It returns what to say if the purchase was not closed. */
export async function closeByPerson(env: Bindings, row: Campaign, by: {id: string; name: string}, at: string) {
  if (closedAsLost(row)) return null
  // Nobody has looked yet: this press is the first look.
  const reason = notClosable(row,at)
  if (reason && (row.search || row.networkId || row.pending !== 'create')) return reason
  const network = adNetwork(env)
  if (network.missing.length) return 'No ad network is connected, so Trivet cannot look for this purchase first.'
  if (row.network !== network.name || row.source !== network.source) return 'This purchase belongs to a different network connection, so Trivet cannot look for it first.'
  try { if (await lookFor(env.DB,network,row,at)) return 'The network knows this purchase after all. It counts as before.' }
  catch (error) {
    if (error instanceof NetworkFailure) return 'The network could not be asked just now, so nothing was closed. Try again later.'
    throw error
  }
  const {meta} = await env.DB.prepare(closing.sql+' 1').bind(...closing.values(row,{id:by.id,label:by.name},at)).run()
  return meta.changes ? null : notClosable((await loadCampaign(env.DB,row.id))!,at) ?? 'This purchase changed meanwhile. Look at it again.'
}

/** The hourly look for purchases without an answer, closed or not. It sends nothing to buy, change or stop. */
export async function lookAgain(env: Bindings, now: number) {
  const network = adNetwork(env), at = new Date(now).toISOString()
  if (!network.missing.length) {
    // A purchase of the last minutes can still be on its way.
    const {results} = await env.DB.prepare(`SELECT c.id FROM trivet_campaigns c LEFT JOIN trivet_lost_purchases lost ON lost.campaign=c.id
      WHERE c.network_id IS NULL AND c.pending='create' AND c.network=? AND c.source=? AND c.created<?
      ORDER BY coalesce(lost.last_empty,''),c.created LIMIT 20`).bind(network.name,network.source,new Date(now-6e5).toISOString()).all<{id: string}>()
    for (const {id} of results) {
      const row = await loadCampaign(env.DB,id)
      try { if (row) await lookFor(env.DB,network,row,at) }
      catch (error) { if (!(error instanceof NetworkFailure)) throw error }
    }
  }
  await tellOwner(env,at)
}

/** One mail to the owner for each closed purchase that turned up. Without mail the Campaigns page and the agent's reads say it. */
async function tellOwner(env: Bindings, at: string) {
  const sender = operatorMail(env)
  if (!sender || !env.MAIL_FROM) return
  const owner = await env.DB.prepare("SELECT email FROM oa_operators WHERE role='owner' AND status='active'").first<{email: string}>()
  if (!owner) return
  const {results} = await env.DB.prepare(`SELECT campaign FROM trivet_lost_purchases WHERE closed_at IS NOT NULL AND found_at>? AND told_at IS NULL
    ORDER BY found_at LIMIT 20`).bind(new Date(Date.parse(at)-7*day).toISOString()).all<{campaign: string}>()
  for (const {campaign} of results) {
    const row = await loadCampaign(env.DB,campaign)
    // One that was stopped since is not running. Campaigns still says that it turned up.
    if (!row || confirmedStop(row)) continue
    const says = [`The purchase ${quote(row.spec.name)} was closed as lost on ${row.search!.closed!.slice(0,10)}. The ad network now knows it, so it may be running and costing money.`,
      `Its full cap of ${money(row.spec.capMicros,row.spec.currency)} counts again. Nothing was bought a second time. If you do not want it, ${
        row.networkId ? 'stop it' : 'stop it at the network itself. Its answer does not match the purchase, so Trivet cannot stop it'}.`]
    const link = `${env.AUTH_ORIGIN}/app?campaigns=${row.id}`, stop = row.networkId && `${env.AUTH_ORIGIN}/app?stop=${row.id}`
    let result
    try {
      result = await sender.send({deliveryId:'trivet-found-'+row.id,from:env.MAIL_FROM,to:[owner.email],subject:'An ad purchase that was closed as lost has turned up',
        text:[...says,...(stop ? ['Stop it: '+stop] : []),'Open the campaign: '+link].join('\n\n'),html:says.map(line => `<p>${escape(line)}</p>`).join('')+`${stop ? `<p><a href="${escape(stop)}">Stop this ad</a></p>` : ''}<p><a href="${escape(link)}">Open the campaign</a></p>`,
        headers:{'Auto-Submitted':'auto-generated'}})
    } catch { return }
    // The next hour tries again under the same delivery ID, for a week.
    if (result?.status === 'accepted') await env.DB.prepare('UPDATE trivet_lost_purchases SET told_at=? WHERE campaign=?').bind(at,campaign).run()
  }
}
