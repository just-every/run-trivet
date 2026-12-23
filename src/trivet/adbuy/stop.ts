import type { Bindings } from '../../auth.server'
import { operatorMail } from '../../mail.server.mjs'
import { escape } from '../close/format.ts'
import { lookFor } from './lost.ts'
import { NetworkFailure, type AdNetwork, type NetworkCampaign } from './network.ts'
import { adNetwork } from './providers.ts'
import { quote } from './review.ts'
import { flagObservation, hash, loadCampaign, markPending, observationIssue, observe, type Campaign } from './store.ts'

// A person's own stop. It is saved before anything is sent, so a lost answer, a restart or a pause of all agents cannot
// lose it, and it needs no agent. It then goes the way of an agent's stop: a pending stop refuses every other change, and
// a later answer to an earlier request cannot take it back. Only a read that says stopped confirms it. Until then the
// hourly job sends it again.

export type StopRole = 'owner' | 'admin'
/** Why the last try did not confirm the stop. */
export type StopReason = 'silent' | 'refused' | 'token' | 'not_connected' | 'other_connection' | 'not_found' | 'not_stopped' | 'conflict'
export interface PersonStop {
  campaign: string; at: string; by: string; byId: string; role: StopRole
  /** When a read first said stopped. */
  confirmed: string | null
  /** When Trivet last found that the network no longer stood by a stop it had confirmed. */
  reopened: string | null
  last: { at: string; why: StopReason } | null
  /** A person's yes to buy this ad again. */
  again: { at: string; by: string; role: StopRole } | null
}

/** The network said stopped, and nothing it said since contradicts that. A lost change of a stopped ad starts nothing, and a corrected cost is no contradiction. */
export const confirmedStop = ({observed, pending}: Campaign) => observed?.status === 'stopped' && (observed.uncertainty ?? 'spend_regression') === 'spend_regression' && pending !== 'stop'
/** The same for a row `c` in the store. */
const saidStopped = `(json_extract(c.observed,'$.status') IS 'stopped' AND coalesce(json_extract(c.observed,'$.uncertainty'),'spend_regression')='spend_regression' AND c.pending IS NOT 'stop')`

const clock = () => new Date().toISOString()
const stopId = (campaign: string) => hash('trivet.person.stop', campaign)
const columns = `campaign,recorded AS at,actor AS by,actor_id AS byId,json_extract(evidence,'$.stop.role') AS role,json_extract(evidence,'$.stop.confirmed') AS confirmed,
  json_extract(evidence,'$.stop.reopened') AS reopened,json_extract(evidence,'$.stop.last') AS last,json_extract(evidence,'$.stop.again') AS again`
type Row = Omit<PersonStop, 'last' | 'again'> & {last: string | null; again: string | null}
const parse = ({last, again, ...row}: Row): PersonStop => ({...row, last: last ? JSON.parse(last) : null, again: again ? JSON.parse(again) : null})
const byPerson = "json_type(evidence,'$.stop')='object'"

/** The stops people asked for, for these campaigns or for all. */
export async function personStops(db: D1Database, campaigns?: string[]) {
  return (await db.prepare(`SELECT ${columns} FROM trivet_campaign_decisions WHERE ${byPerson} AND (? IS NULL OR campaign IN (SELECT value FROM json_each(?))) ORDER BY recorded DESC`)
    .bind(...Array(2).fill(campaigns ? JSON.stringify(campaigns) : null)).all<Row>()).results.map(parse)
}
const mark = (db: D1Database, campaign: string, path: 'last' | 'told' | 'again', value: unknown) => db.prepare(`UPDATE trivet_campaign_decisions
  SET evidence=json_set(evidence,'$.stop.${path}',json(?)) WHERE campaign=? AND ${byPerson}`).bind(JSON.stringify(value), campaign).run()

/** Saved as a decision on the campaign, with the figures the person saw. An agent and an earlier version read it as one. */
async function save(db: D1Database, row: Campaign, by: {id: string; name: string; role: StopRole}, at: string) {
  const {currency} = row.spec, o = row.observed, day = at.slice(0,10), first = row.created.slice(0,10)
  const tomorrow = new Date(Date.parse(day)+864e5).toISOString().slice(0,10)
  const evidence = {
    window: {from: row.spec.startDate && row.spec.startDate < day ? row.spec.startDate : first, to: tomorrow, time_zone: 'UTC', end: 'exclusive'},
    campaign: {read: 'retained', reasons: [], revision: row.revision, status: row.status, pending: row.pending, uncertainty: o?.uncertainty ?? null, drift: [], currency,
      dailyBudgetMicros: row.spec.dailyBudgetMicros, capMicros: row.spec.capMicros, headroomMicros: null, capReached: null,
      network_state: o && {status: o.status, review: o.review, version: o.version, spentMicros: o.spentMicros, dailyBudgetMicros: o.dailyBudgetMicros, capMicros: o.capMicros, as_of: row.observedAt}},
    spend: {status: o ? 'partial' : 'read_failed', reasons: ['provisional'], as_of: row.observedAt, totals: o ? [{currency, spendMicros: o.spentMicros}] : null},
    results: null,
    stop: {role: by.role, confirmed: null, reopened: null, last: null, told: null, again: null},
  }
  const id = await stopId(row.id)
  await db.prepare(`INSERT INTO trivet_campaign_decisions(id,campaign,request,recorded,choice,reasons,revisit,evidence,actor,actor_id)
    SELECT ?,?,?,?,'stop',?,NULL,?,?,? WHERE NOT EXISTS(SELECT 1 FROM trivet_campaign_decisions WHERE id=?)
      AND EXISTS(SELECT 1 FROM trivet_campaigns WHERE id=?) AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin'))`)
    .bind(id,row.id,id,at,`Asked for by the ${by.role} in Trivet. Buying this ad again needs a person's new yes.`,JSON.stringify(evidence),by.name,by.id,id,row.id,by.id).run()
}

const failed = (error: unknown): StopReason => {
  if (!(error instanceof NetworkFailure)) throw error
  return error.kind === 'unavailable' ? 'silent' : error.kind === 'not_connected' ? 'not_connected' : error.details.needs ? 'token' : error.details.code === 'not_found' ? 'not_found' : 'refused'
}

/** Save what a read said. A read that raced another one is compared again with what that one left. `before` is what was saved as the read began. */
async function settle(db: D1Database, id: string, found: NetworkCampaign, at: string, before: string | null): Promise<'stopped' | StopReason> {
  for (let turn = 0; turn < 3; turn++) {
    const latest = (await loadCampaign(db,id))!, issue = observationIssue(latest,found)
    if (issue) {
      // An older answer that a newer read overtook says nothing. If none did, the network contradicts itself.
      if (confirmedStop(latest) && issue === 'stale_version' && (found.status === 'stopped' || latest.observedJson !== before)) return 'stopped'
      await flagObservation(db,latest,issue)
      if (confirmedStop(latest) && issue === 'spend_regression') return 'stopped'
      return 'conflict'
    }
    const stopped = found.status === 'stopped'
    if (await observe(db,latest,found,at,stopped ? {...(latest.status === 'stopped' ? {} : {status:'stopped' as const})} : {pending:latest.pending})) return stopped ? 'stopped' : 'not_stopped'
  }
  return 'conflict'
}

async function readBack(db: D1Database, network: AdNetwork, id: string, networkId: string) {
  const before = (await loadCampaign(db,id))!.observedJson
  return network.read(networkId).then(found => found.id === networkId ? settle(db,id,found,clock(),before) : 'conflict' as const,failed)
}

/** Send the stop and read the ad back. The same request ID goes out as long as the ad has not changed, so the network carries it out once. */
async function send(db: D1Database, network: AdNetwork, id: string): Promise<'stopped' | StopReason> {
  let why: StopReason = 'silent'
  // An answer that was lost before the network acted leaves the ad running. The read shows it, and the stop goes out once more.
  for (let turn = 0; turn < 2; turn++) {
    const row = (await loadCampaign(db,id))!, networkId = row.networkId!
    const sent = await network.setStatus(networkId,await hash('trivet.person.stop',id,row.observed?.version ?? ''),'stopped').then(() => null,failed)
    const read = await readBack(db,network,id,networkId)
    if (read === 'stopped') return read
    why = read === 'not_stopped' ? sent === 'refused' ? sent : read : read
    if (read !== 'not_stopped' || sent !== 'silent') return why
  }
  return why
}

/** One whole try, by the press or by the hourly job. It marks what came of it. Null if there is no such purchase any more, because the network refused it. */
async function attempt(env: Bindings, id: string) {
  const network = adNetwork(env), db = env.DB, [stop] = await personStops(db,[id])
  async function run(): Promise<'stopped' | StopReason | null> {
    let row = await loadCampaign(db,id)
    if (!row) return null
    const reachable = !network.missing.length && row.network === network.name && row.source === network.source
    if (confirmedStop(row)) {
      if (stop.confirmed || !reachable) return 'stopped'
      // An answer to someone else's request said stopped. A person's stop counts as confirmed once the ad is read back.
      const why = await readBack(db,network,id,row.networkId!)
      if (why === 'stopped' || confirmedStop((await loadCampaign(db,id))!)) return why
    }
    if (network.missing.length) return 'not_connected'
    if (!reachable) return 'other_connection'
    if (!row.networkId) {
      // The answer to the purchase is still open. It is looked for, and stopped as soon as the network names it.
      const why = await lookFor(db,network,row,clock()).then(found => found ? 'conflict' as const : 'not_found' as const,failed)
      row = await loadCampaign(db,id)
      if (!row?.networkId) return row && why
    }
    await markPending(db,id,'stop',clock(),{beforeStatusVersion:row.observed?.version})
    return send(db,network,id)
  }
  const outcome = stop ? await run() : null
  if (outcome === 'stopped') await db.prepare(`UPDATE trivet_campaign_decisions SET evidence=json_set(evidence,'$.stop.confirmed',
    coalesce(json_extract(evidence,'$.stop.confirmed'),(SELECT observed_at FROM trivet_campaigns WHERE id=campaign))) WHERE campaign=? AND ${byPerson}`).bind(id).run()
  else if (outcome) {
    await mark(db,id,'last',{at:clock(),why:outcome})
    // The network had confirmed this stop and no longer stands by it. From here on it is open again, and a person is told.
    if (stop.confirmed) await db.prepare(`UPDATE trivet_campaign_decisions SET evidence=json_set(evidence,'$.stop.confirmed',NULL,'$.stop.reopened',?) WHERE campaign=? AND ${byPerson}`).bind(clock(),id).run()
  }
  return outcome
}

/** A person's press. It answers once the ad is confirmed as stopped, or after a few seconds, and the rest goes on behind it. */
export async function stopByPerson(env: Bindings, row: Campaign, by: {id: string; name: string; role: StopRole}, waitUntil: (work: Promise<unknown>) => void, patience = 8000) {
  if (confirmedStop(row)) return
  await save(env.DB,row,by,clock())
  if (!(await personStops(env.DB,[row.id])).length) return
  if (row.networkId) await markPending(env.DB,row.id,'stop',clock(),{beforeStatusVersion:row.observed?.version})
  const work = attempt(env,row.id)
  waitUntil(work)
  let timer: ReturnType<typeof setTimeout> | undefined
  const outcome = await Promise.race([work,new Promise<null>(resolve => { timer = setTimeout(resolve,patience,null) })])
  clearTimeout(timer)
  // The page says it to whoever asked for the stop, so no mail has to. Someone who left it open, or was written to, still hears of the end.
  if (outcome === 'stopped') await env.DB.prepare(`UPDATE trivet_campaign_decisions SET evidence=json_set(evidence,'$.stop.told','stopped')
    WHERE campaign=? AND actor_id=? AND ${byPerson} AND json_extract(evidence,'$.stop.told') IS NULL`).bind(row.id,by.id).run()
}

/** A purchase can be answered after a person has already stopped it. Then the stop goes out at once and not at the next hour. */
export async function stopIfAsked(env: Bindings, id: string) {
  const [stop] = await personStops(env.DB,[id])
  if (stop && !stop.confirmed) await attempt(env,id)
}

/** The hourly job: every stop a person asked for is sent and read again if no read has confirmed it, or if the network has contradicted it since. */
export async function stopAgain(env: Bindings, now: number) {
  const {results} = await env.DB.prepare(`SELECT campaign FROM trivet_campaign_decisions JOIN trivet_campaigns c ON c.id=campaign
    WHERE ${byPerson} AND (json_extract(evidence,'$.stop.confirmed') IS NULL OR NOT ${saidStopped})
    ORDER BY coalesce(json_extract(evidence,'$.stop.last.at'),''),recorded LIMIT 20`).all<{campaign: string}>()
  // Each answer is saved with its own time. A slow network can hold this job for a minute.
  const done = await Promise.allSettled(results.map(({campaign}) => attempt(env,campaign)))
  await tell(env,now)
  const broken = done.find(item => item.status === 'rejected')
  if (broken) throw broken.reason
}

/** What a person can do at the network itself, while Trivet cannot confirm the stop. Trivet knows only the address it sends to,
 * which need not be the page where people sign in, so the way without a sign-in is named too. */
export function atTheNetwork(row: Campaign) {
  return `Sign in on the website of the ad company that this ad was bought from. Trivet reaches that company at ${row.source}. Look in its list of ads or campaigns for ${quote(row.spec.name)} and stop it there. ${
    row.networkId ? `Its number at that company is ${row.networkId}.` : `Trivet has no number for the ad from that company. The number of the order is ${row.id}.`} If you cannot sign in there, call or write to that company, give them the number and tell them to stop the ad. If you do not know which company it is, ask whoever connected Trivet to it.`
}

/** Whether this installation can send those mails. */
export const canTell = (env: Bindings) => Boolean(operatorMail(env) && env.MAIL_FROM)

/** One mail if a stop is still open at the next hour, and one when it is confirmed after the person had to leave without that. */
async function tell(env: Bindings, now: number) {
  const sender = operatorMail(env)
  if (!sender || !env.MAIL_FROM) return
  // Whoever pressed is told. If they have left since, the owner is.
  const {results} = await env.DB.prepare(`SELECT campaign,recorded,json_extract(evidence,'$.stop.confirmed') AS confirmed,json_extract(evidence,'$.stop.reopened') AS reopened,
      coalesce((SELECT email FROM oa_operators WHERE id=actor_id AND status='active'),(SELECT email FROM oa_operators WHERE role='owner' AND status='active' LIMIT 1)) AS email
    FROM trivet_campaign_decisions WHERE ${byPerson} AND coalesce(json_extract(evidence,'$.stop.confirmed'),?)>?
      AND coalesce(json_extract(evidence,'$.stop.told'),'')<>CASE WHEN json_extract(evidence,'$.stop.confirmed') IS NULL THEN 'open' ELSE 'stopped' END LIMIT 20`)
    .bind(new Date(now).toISOString(),new Date(now-7*864e5).toISOString()).all<{campaign: string; recorded: string; confirmed: string | null; reopened: string | null; email: string | null}>()
  for (const {campaign,recorded,confirmed,reopened,email} of results) {
    const row = await loadCampaign(env.DB,campaign)
    // The network has answered stopped and only the reading back is missing: nothing says that it may still run.
    if (!row || !email || !confirmed && confirmedStop(row)) continue
    const name = quote(row.spec.name), asked = recorded.slice(0,16).replace('T',' ')+' UTC'
    const says = confirmed ? [`The ad ${name}, which you told Trivet to stop at ${asked}, is stopped. The ad network said so at ${confirmed.slice(0,16).replace('T',' ')} UTC.`,
      'It can still charge for what ran before that. Trivet does not start this ad again.']
      : [`You told Trivet to stop the ad ${name} at ${asked}. ${reopened ? 'The ad network had said that it was stopped, but its latest answers do not agree with that' : 'The ad network has not confirmed it'}, so the ad may still be running and costing money.`,
        `To be sure now: ${atTheNetwork(row)} Trivet tries again every hour and writes once more when it is stopped.`]
    const link = `${env.AUTH_ORIGIN}/app?stop=${row.id}`, told = confirmed ? 'stopped' : 'open'
    let result
    try {
      result = await sender.send({deliveryId:`trivet-stop-${told}-${row.id}${reopened ? '-'+Date.parse(reopened) : ''}`,from:env.MAIL_FROM,to:[email],subject:confirmed ? 'The ad is stopped' : 'The ad may still be running',
        text:[...says,link].join('\n\n'),html:says.map(line => `<p>${escape(line)}</p>`).join('')+`<p><a href="${escape(link)}">Open the ad in Trivet</a></p>`,
        headers:{'Auto-Submitted':'auto-generated'}})
    } catch { return }
    if (result?.status === 'accepted') await mark(env.DB,campaign,'told',told)
  }
}

/** Whoever stopped the ad can allow a new copy, and so can the owner. */
export const mayAllow = (stop: PersonStop, by: {id: string; role: StopRole}) => by.role === 'owner' || by.id === stop.byId

/** A person's new yes. From then on an agent may buy this ad again under company policy. The stopped one stays stopped. */
export async function allowAgain(db: D1Database, campaign: string, by: {id: string; name: string; role: StopRole}) {
  const [stop] = await personStops(db,[campaign])
  if (stop && mayAllow(stop,by)) await mark(db,campaign,'again',{at:clock(),by:by.name,role:by.role})
}
