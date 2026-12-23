import { operatorAuth, type Bindings } from '../../auth.server'
import { escape } from '../close/format.ts'
import { endedLately, endPassed, startPassed } from './dates.ts'
import { personStops } from './stop.ts'
import { canRun } from './stop-page.ts'
import { allCampaigns } from './store.ts'

// What the pages of the agent door say about ads. Those pages come from Base, so the lines are put into the finished page.

/** Under the button that pauses agents: the ads that go on all the same, each with its own stop. */
async function runningAds(env: Bindings) {
  const open = canRun(await allCampaigns(env.DB)), shown = open.slice(0,5)
  if (!open.length) return ''
  const asked = new Set((await personStops(env.DB,shown.map(row => row.id))).map(stop => stop.campaign))
  return `<section aria-label="Ads"><h2>Ads that can run</h2><p>Pausing agents does not stop an ad. You stop it here yourself.</p><ul class="stack">${
    shown.map(row => `<li><a class="row-title" href="/app?stop=${escape(row.id)}">${asked.has(row.id) ? `${escape(row.spec.name)}: stop asked for, not confirmed yet` : `Stop ${escape(row.spec.name)}`}</a></li>`).join('')}</ul>${
    open.length > shown.length ? `<p><a href="/app?campaigns">All ${open.length} ads</a></p>` : ''}</section>`
}

/** Requests that ended because the ad's last day passed. They no longer wait, so nothing else on the page names them. */
async function endedRequests(env: Bindings) {
  const ended = await endedLately(env.DB,Date.now())
  return ended.length ? `<section aria-label="Ended requests"><h2>Ended without your answer</h2><ul class="stack">${
    ended.map(row => `<li>${escape(row.message)} <a href="/agents/approvals/${escape(row.id)}">Open the request</a></li>`).join('')}</ul></section>` : ''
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
  const start = id ? await startPassed(env.DB,decodeURIComponent(id),Date.now()) : null
  const lines = id ? start ? `<div class="notice" data-start-passed><p><strong>${escape(start)}</strong></p></div>` : '' : await endedRequests(env)+await runningAds(env)
  return lines ? new HTMLRewriter().on(id ? 'p.state' : 'div.heading',{element(place) { place.after(lines,{html:true}) }}).transform(response) : response
}
