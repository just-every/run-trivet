import { escape } from '../report.ts'
import { proposedAmount } from './proposal.ts'
import type { Draft, recentDrafts } from './drafts.ts'

function byline(draft: Pick<Draft,'actor'|'recorded'>) {
  return escape(draft.actor) + ' · ' + escape(draft.recorded.replace('T',' ').slice(0,16)) + ' UTC'
}

function detail(draft: Draft) {
  const { proposal:p, id, previousId, revision } = draft
  return `<h1>Budget for ${escape(p.month)}</h1>
    <p class="lede">Private proposal · Revision ${revision}<br>${byline(draft)}</p>
    <section class="callout">
      <h2>${escape(proposedAmount(p))}</h2>
      <p>This proposal does not authorise spending or change ad delivery. Actual spend and results are unmeasured here.</p>
    </section>
    <h2>Reason for the proposal</h2>
    <p class="rationale">${escape(p.rationale)}</p>
    ${p.revisit ? `<p><b>Revisit ${escape(p.revisit)}</b></p>` : ''}
    <p>Draft ID <code>${escape(id)}</code></p>
    ${previousId ? `<a href="/app?budget=${escape(previousId)}">Open previous revision</a>` : ''}`
}

export function budgetView(list: Awaited<ReturnType<typeof recentDrafts>>, current: Draft|null) {
  return `${current ? detail(current) : `<h1>Budget drafts</h1>
    <p class="lede">Your agent can save a private proposal here before you have an ad account or a month of results. A proposal can recommend no new spend.</p>`}
    ${list.length ? `<aside><h2>Recent proposals</h2>${list.map(draft =>
      `<a href="/app?budget=${escape(draft.id)}">${escape(draft.month)} · Revision ${draft.revision} <span>${byline(draft)}</span></a>`).join('')}</aside>` :
      '<p>No proposals saved yet. Ask your paired agent to save a budget with its rationale and a date to revisit it.</p>'}`
}
