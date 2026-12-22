import { amount, escape } from '../close/format.ts'
import { proposedAmount } from '../budget/proposal.ts'
import type { Revision } from '../budget/drafts.ts'
import type { CampaignDecision } from './decisions.ts'
import type { NetworkStatus } from './network.ts'
import type { Campaign, Commitment } from './store.ts'

const when = (iso: string) => `<time datetime="${escape(iso)}">${escape(iso.replace('T',' ').slice(0,16))} UTC</time>`
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const money = (micros: number, currency: string) => escape(amount(currency)(micros))
const delivery: Record<NetworkStatus, string> = {active:'Running',paused:'Paused',stopped:'Stopped',in_review:'Held for review by the network',rejected:'Rejected by the network'}
const calls = {keep:'Keep',change:'Change',pause:'Pause',stop:'Stop'}
const unknown = 'Unknown'

/** What the figures behind a decision leave open. An empty record says so and is never shown as a zero. */
function open({spend,results}: CampaignDecision['evidence']) {
  const line = results?.source, loose = results?.unattributed ?? []
  const unmatched = loose.reduce((sum,group) => sum+group.inquiries,0), funded = loose.reduce((sum,group) => sum+group.funded,0)
  return [
    ...(!spend.totals ? ['The network gave no cost for this decision'] : spend.reasons.includes('provisional') ? ['Recent cost can still change'] : []),
    ...(!results ? ['No inquiry records were supplied'] : ['Inquiries counted through '+results.through]),
    ...(line?.open ? [count(line.open,'inquiry','inquiries')+' still open'] : []),
    ...(line?.outcomeUnknown ? [count(line.outcomeUnknown,'inquiry has','inquiries have')+' no recorded outcome'] : []),
    ...(line?.contributionUnknown ? [count(line.contributionUnknown,'funded job has','funded jobs have')+' no contribution figure yet'] : []),
    ...(unmatched ? [count(unmatched,'inquiry matches','inquiries match')+' no campaign'+(funded ? ', '+funded+' funded' : '')] : []),
  ]
}

function figures({evidence}: CampaignDecision) {
  const {spend,results} = evidence, line = results?.source
  const amounts = (key: 'contributionMicros'|'contributionLessSpendMicros') => line?.money.length
    ? line.money.map(row => row[key] === null ? unknown : money(row[key],row.currency)).join('<br>') : unknown
  const tally = (value?: number|null) => value ?? unknown
  return `<dl>${([
    ['Cost',spend.totals ? spend.totals.map(row => money(row.spendMicros,row.currency)).join('<br>') : unknown],
    ['Inquiries',tally(line?.inquiries)],['Funded jobs',tally(line?.funded)],
    ['Contribution so far',amounts('contributionMicros')],['Contribution less cost so far',amounts('contributionLessSpendMicros')],
  ] as const).map(([label,value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`
}

function decision(row: CampaignDecision) {
  const {window} = row.evidence
  return `<h3>${calls[row.choice]}</h3>
    <p class="rationale">${escape(row.reasons)}</p>
    ${figures(row)}
    <p class="note">Cost and inquiries from ${escape(window.from)}, before ${escape(window.to)}. ${open(row.evidence).map(escape).join('. ')}.</p>
    <p class="byline">${escape(row.actor)} · ${when(row.recorded)}${row.revisit ? ' · Look again '+escape(row.revisit) : ''}</p>`
}

function section(c: Campaign, decisions: CampaignDecision[]) {
  const o = c.observed, [latest,...earlier] = decisions
  const pending = c.pending ?? (o?.pendingChange ? 'change' : null)
  return `<section class="campaign" id="${escape(c.id)}">
    <h2>${escape(c.spec.name)}</h2>
    <p><strong>${o ? delivery[o.status] : 'Not confirmed by the network'}</strong>${pending ? ` · A ${escape(pending)} is not confirmed yet` : ''}${o?.uncertainty ? ' · The last network answer conflicts with an earlier one' : ''}
      · ${o ? `${money(o.spentMicros,c.spec.currency)} spent of a ${money(c.spec.capMicros,c.spec.currency)} cap · Last read ${when(c.observedAt!)}`
        : `Cap ${money(c.spec.capMicros,c.spec.currency)} · Spend unknown`}</p>
    ${o?.review ? `<p>Network note: ${escape(o.review)}</p>` : ''}
    ${latest ? decision(latest) : '<p>No decision recorded yet. Cost and results are not measured here.</p>'}
    ${earlier.length ? `<details><summary>Earlier decisions (${earlier.length})</summary>${earlier.map(decision).join('')}</details>` : ''}
  </section>`
}

function commitment(c: Commitment) {
  return `<p>All campaigns together can cost up to <strong>${money(c.committedMicros,c.currency)}</strong>. ${[
    ...(c.openCampaigns ? [`${money(c.openCapMicros,c.currency)} is the full cap of ${count(c.openCampaigns,'campaign','campaigns')} that can still spend.`] : []),
    ...(c.closedCampaigns ? [`${money(c.closedSpentMicros,c.currency)} was spent by ${count(c.closedCampaigns,'ended campaign','ended campaigns')}, last read ${when(c.closedReadSince!)}. A late charge can still add to it.`] : []),
  ].join(' ')}</p>`
}

/** What the agent bought, decided and measured, for the owner. It reads saved records and calls no network. */
export function campaignsView(campaigns: Campaign[], decisions: CampaignDecision[], commitments: Commitment[], proposal: Revision|undefined, next: string|null) {
  if (!campaigns.length) return '<h1 class="draft-title">Campaigns</h1><p>No campaigns bought through Trivet yet.</p>'
  return `<h1 class="draft-title">Campaigns</h1>
    <p class="overline">Saved figures. Each decision keeps the ones it was made on.</p>
    ${commitments.map(commitment).join('')}
    ${proposal ? `<p><a href="/app?budget=${escape(proposal.id)}">Latest budget proposal and the reasons for it</a> · ${escape(proposal.month)} · ${escape(proposedAmount(proposal))}</p>` : ''}
    ${campaigns.map(c => section(c,decisions.filter(row => row.campaign === c.id))).join('')}
    ${next ? `<p><a href="/app?campaigns&amp;after=${escape(next)}">Older campaigns</a></p>` : ''}`
}
