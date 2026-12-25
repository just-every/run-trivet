import { escape } from '../close/format.ts'
import { proposedAmount } from './proposal.ts'
import { againstLimit, outsideText } from './outside.ts'
import type { Draft, Revision } from './drafts.ts'

const assurance = '<p class="assurance">This proposal does not authorise spending or change ad delivery.</p>'
const month = (key: string) => new Date(key+'-01').toLocaleDateString('en-US',{month:'long',year:'numeric',timeZone:'UTC'})
const amount = (row: Revision) => escape(proposedAmount(row))
const url = (row: Revision) => '/app?budget='+escape(row.id)

function revisit({month,revisit}: Revision) {
  if (!revisit) return ''
  const year = revisit.slice(0,4) === month.slice(0,4) ? undefined : 'numeric'
  return `<time datetime="${escape(revisit)}">Revisit ${new Date(revisit).toLocaleDateString('en-US',{month:'long',day:'numeric',year,timeZone:'UTC'})}</time>`
}

function byline(row: Revision) {
  return `<span class="byline">${escape(row.actor)} · <time datetime="${escape(row.recorded)}">${escape(row.recorded.replace('T',' ').slice(0,16))} UTC</time></span>`
}

function status(row: Revision, current: boolean) {
  return `<span class="${current ? 'current' : 'past'}">${current ? 'Current' : 'Superseded'} · Revision ${row.revision}</span>`
}

const measured = '<a href="/app?campaigns">Open Campaigns for actual spend and results</a>'

/** What the draft says of the month's money elsewhere, and what is left of the limit. */
const told = ({outside,month,currency}: Revision, bought: boolean) => !outside ? '' : `<p>As told to Trivet: ${outsideText(outside,month,currency!)}${
  againstLimit(outside,currency!)}${bought ? ' What was bought through Trivet comes on top.' : ''}</p>`

function detail(chain: Revision[], draft: Draft, bought: boolean) {
  const i = chain.findIndex(row => row.id === draft.id)
  const row = chain[i], head = chain[0], previous = chain[i+1]
  return `<article class="proposal">
    <div class="versions">
      ${i ? `<a href="${url(head)}">Open current revision ${head.revision} · ${amount(head)}</a>` : ''}
      ${previous ? `<a href="${url(previous)}">Open revision ${previous.revision} · Previously ${amount(previous)}</a>` : ''}
    </div>
    <h1>${month(row.month)}</h1>
    <div class="terms"><strong>Private proposal</strong>${status(row,!i)}${revisit(row)}</div>
    <div class="decision">
      <div>Proposed new spend<strong>${amount(row)}</strong></div>
      ${bought ? measured : `<span>${draft.proposal.outside ? 'Spend as told below, not measured by Trivet' : 'Actual spend unmeasured'}</span><span>Results unmeasured</span>`}
    </div>
    ${told(row,bought)}
    ${assurance}
    <h2>Author’s reason</h2>
    <p class="rationale">${escape(draft.proposal.rationale)}</p>
    ${byline(row)}
    <details><summary>Draft ID</summary><code>${escape(draft.id)}</code></details>
  </article>`
}

function group(chain: Revision[], cue: string, bought: boolean) {
  const heading = 'proposal-'+escape(chain.at(-1)!.id)
  const history = `<div class="history">
      ${bought ? `<p>${measured}</p>` : `<dl><div><dt>Actual spend</dt><dd>${chain[0].outside ? 'As told above, not measured' : 'Unmeasured'}</dd></div><div><dt>Results</dt><dd>Unmeasured</dd></div></dl>`}
      <div><h3>Proposed new spend</h3>
        ${chain.map((row,i) => `<a class="revision" href="${url(row)}"
          id="revision-${escape(row.id)}" aria-labelledby="${heading} revision-${escape(row.id)}">
          ${status(row,!i)}<strong>${amount(row)}</strong>${revisit(row)}
          ${byline(row)}<span aria-hidden="true">→</span></a>`).join('')}
      </div>
    </div>`
  return `<section class="proposal-group">
    <h2 id="${heading}">${month(chain[0].month)} <span>· Private proposal${cue}</span></h2>
    ${told(chain[0],bought)}
    ${assurance}
    ${chain.length > 3 ? `<details open>
      <summary id="toggle-${heading}" aria-labelledby="toggle-${heading} ${heading}">
        <span>Hide</span><span>Show</span> ${chain.length} revisions
      </summary>
      ${history}
    </details>` : history}
  </section>`
}

export function budgetView(chains: Revision[][], draft: Draft|null, bought: boolean) {
  if (draft) return detail(chains.find(chain => chain.some(row => row.id === draft.id))!,draft,bought)
  const roots = chains.map(chain => chain.at(-1)!)
  const months = new Map<string,number>()
  const prefixes = new Set<string>()
  const collisions = new Set<string>()
  for (const root of roots) {
    months.set(root.month,(months.get(root.month) ?? 0)+1)
    const prefix = root.id.slice(0,8)
    if (prefixes.has(prefix)) collisions.add(prefix)
    prefixes.add(prefix)
  }
  return `<h1 class="draft-title">Budget drafts</h1><p class="overline">Recent proposals</p>` + chains.map((chain,i) => {
    const root = roots[i]
    const prefix = root.id.slice(0,8)
    const cue = collisions.has(prefix) ? root.id : prefix+'…'
    return group(chain,months.get(root.month)! > 1 ? ' · Original ID '+escape(cue) : '',bought)
  }).join('')
}
