import { operatorAuth, type Bindings } from '../../auth.server'
import { escape } from '../close/format.ts'
import { endedLately, endPassed, startPassed } from './dates.ts'
import { adNetwork } from './providers.ts'
import { newCampaign } from './spec.ts'
import { personStops } from './stop.ts'
import { notStopped } from './stop-page.ts'
import { copyNeeds } from './stopped.ts'
import { allCampaigns } from './store.ts'

// What the pages of the agent door say about ads. Those pages come from Base, so the lines are put into the finished page.

/** Under the button that pauses agents: the ads that go on all the same, each with its own stop. */
async function runningAds(env: Bindings) {
  const {running,waiting} = notStopped(await allCampaigns(env.DB),Date.now()), open = [...running,...waiting], shown = open.slice(0,5)
  if (!open.length) return ''
  const asked = new Set((await personStops(env.DB,shown.map(row => row.id))).map(stop => stop.campaign))
  return `<section aria-label="Ads"><h2>Ads that are not stopped</h2><p>Pausing agents does not stop an ad. You stop it here yourself.</p><ul class="stack">${
    shown.map(row => `<li><a class="row-title" href="/app?stop=${escape(row.id)}">${asked.has(row.id) ? `${escape(row.spec.name)}: stop asked for, not confirmed yet` : `Stop ${escape(row.spec.name)}`}</a></li>`).join('')}</ul>${
    open.length > shown.length ? `<p><a href="/app?campaigns">All ${open.length} ads</a></p>` : ''}</section>`
}

/** Requests that ended because the ad's last day passed. They no longer wait, so nothing else on the page names them. */
async function endedRequests(env: Bindings) {
  const ended = await endedLately(env.DB,Date.now())
  return ended.length ? `<section aria-label="Ended requests"><h2>Ended without your answer</h2><ul class="stack">${
    ended.map(row => `<li>${escape(row.message)} <a href="/agents/approvals/${escape(row.id)}">Open the request</a></li>`).join('')}</ul></section>` : ''
}

/** The lines of an ad request that say what a yes does. Values in them are escaped, so they hold no tag. */
const ofAYes = /<li>(?:After a yes · |A yes after |When asked · Left after a yes · )[^<]*<\/li>/g
/** What belongs beside the yes while an ad request waits, and the way to the ad once it is carried out. Null once it closed without a yes: then nothing on the page may say what a yes does. */
async function besideTheYes(env: Bindings, id: string) {
  const row = await env.DB.prepare(`SELECT state,json_extract(saved,'$.args') AS args,json_extract(saved,'$.summary.items') AS items,json_extract(result,'$.result.campaign.id') AS ad FROM agent_door_approvals WHERE id=? AND json_extract(saved,'$.tool')='trivet.campaign.apply'`)
    .bind(id).first<{state: string; args: string | null; items: string | null; ad: string | null}>()
  if (row && ['rejected','refused','expired'].includes(row.state)) return null
  if (row?.state === 'executed' && row.ad) return `<p><a href="/app?campaigns=${escape(row.ad)}#${escape(row.ad)}">The ad on the Campaigns page</a></p>`
  if (row?.state !== 'pending' || !row.args) return ''
  const {op,campaign} = JSON.parse(row.args), {source} = adNetwork(env)
  const start = await startPassed(env.DB,id,Date.now())
  const copy = op === 'create' && campaign ? await copyNeeds(env.DB,{network:{source},...newCampaign(campaign,source)},JSON.parse(row.items ?? '[]')) : []
  return `${copy.length ? `<div class="notice" data-stopped-copy>${copy.map(line => `<p><strong>${escape(line)}</strong></p>`).join('')}</div>` : ''}${start ? `<div class="notice" data-start-passed><p><strong>${escape(start)}</strong></p></div>` : ''}`
}

const approval = /^\/agents\/(?:api\/)?approvals(?:\/([^/]+))?/
/** Before the door answers a person, or the Business that shows the request to its owner, end what is over. */
export async function endBefore(path: string, env: Bindings) {
  if (path === '/agents' || path === '/api/rer/native-approval-read' || approval.test(path)) await endPassed(env.DB,Date.now())
}

/** The door's page with those lines, for a person who may act on ads. Anything else passes unchanged. */
export async function withAdNotes(request: Request, env: Bindings, response: Response) {
  const {pathname} = new URL(request.url), id = pathname.startsWith('/agents/approvals/') ? approval.exec(pathname)?.[1] : undefined
  if (request.method !== 'GET' || pathname !== '/agents' && !id || response.status !== 200 || !response.headers.get('content-type')?.startsWith('text/html')) return response
  const session = await operatorAuth(env).getSession(request)
  if (!session || !['owner','admin'].includes(session.operator.role)) return response
  const lines = id ? await besideTheYes(env,decodeURIComponent(id)) : await endedRequests(env)+await runningAds(env)
  if (lines === null) return new Response((await response.text()).replace(ofAYes,''),response)
  return lines ? new HTMLRewriter().on(id ? 'p.state' : 'div.heading',{element(place) { place.after(lines,{html:true}) }}).transform(response) : response
}
