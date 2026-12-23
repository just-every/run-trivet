import { operatorAuth, type Bindings } from '../../auth.server'
import { escape } from '../close/format.ts'
import { confirmedStop } from './stop.ts'
import { allCampaigns, closedAsLost, pastEnd } from './store.ts'

// What the pages of the agent door say about ads. Those pages come from Base, so the lines are put into the finished page.

/** Under the button that pauses agents: the ads that go on all the same, each with its own stop. */
async function runningAds(env: Bindings) {
  const open = (await allCampaigns(env.DB)).filter(row => !confirmedStop(row) && !closedAsLost(row) && !(pastEnd(row) && !row.pending))
  if (!open.length) return ''
  const shown = open.slice(-5).reverse()
  return `<section aria-label="Ads"><h2>Ads that can run</h2><p>Pausing agents does not stop an ad. You stop it here yourself.</p><ul class="stack">${
    shown.map(row => `<li><a class="row-title" href="/app?stop=${escape(row.id)}">Stop ${escape(row.spec.name)}</a></li>`).join('')}</ul>${
    open.length > shown.length ? `<p><a href="/app?campaigns">All ${open.length} ads</a></p>` : ''}</section>`
}

/** The door's page with those lines, for a person who may act on ads. Anything else passes unchanged. */
export async function withAdNotes(request: Request, env: Bindings, response: Response) {
  const {pathname} = new URL(request.url)
  if (request.method !== 'GET' || pathname !== '/agents' || response.status !== 200 || !response.headers.get('content-type')?.startsWith('text/html')) return response
  const session = await operatorAuth(env).getSession(request)
  if (!session || !['owner','admin'].includes(session.operator.role)) return response
  const ads = await runningAds(env)
  return ads ? new HTMLRewriter().on('div.heading',{element(heading) { heading.after(ads,{html:true}) }}).transform(response) : response
}
