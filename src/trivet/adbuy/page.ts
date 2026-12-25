import { escape, ranges, rounded } from '../close/format.ts'
import { proposedAmount } from '../budget/proposal.ts'
import type { Revision } from '../budget/drafts.ts'
import { decisionsKept, type CampaignDecision } from './decisions.ts'
import type { NetworkStatus } from './network.ts'
import type { MonthLeft } from '../budget/month-left.ts'
import { outsideText } from '../budget/outside.ts'
import { closeFrom } from './lost.ts'
import { confirmedStop, type PersonStop } from './stop.ts'
import { stopLine } from './stop-page.ts'
import { closedAsLost, foundAgain, pastEnd, type Campaign, type CampaignTag, type Commitment } from './store.ts'

const when = (iso: string) => `<time datetime="${escape(iso)}">${escape(iso.replace('T',' ').slice(0,16))} UTC</time>`
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const money = (micros: number, currency: string) => escape(rounded(currency)(micros))
const delivery: Record<NetworkStatus, string> = {active:'Running',paused:'Paused',stopped:'Stopped',in_review:'Held for review by the network',rejected:'Rejected by the network'}
const calls = {keep:'Keep',change:'Change',pause:'Pause',stop:'Stop'}
const unknown = 'Unknown'

/** What the figures behind a decision leave open. An empty record says so and is never shown as a zero. */
function open({spend,results}: CampaignDecision['evidence'], sharing: number) {
  const line = results?.source, loose = results?.unattributed ?? []
  // A decision saved before refunds were counted has no refunded field.
  const sum = (key: 'inquiries'|'funded'|'refunded') => loose.reduce((total,group) => total+(group[key] ?? 0),0)
  const kind = !line?.refunded ? 'funded' : !line.funded ? 'refunded' : 'funded or refunded'
  const unmatched = sum('inquiries'), won = (['funded','refunded'] as const).filter(sum).map(key => `, ${sum(key)} ${key}`).join('')
  return [
    ...(!spend.totals ? ['The network gave no cost for this decision'] : spend.reasons.includes('provisional') ? ['Recent cost can still change'] : []),
    ...(spend.totals && spend.notReported ? [`Cost leaves out ${ranges(spend.notReported)}, because the network has not reported it yet`] : []),
    ...(spend.reasons.includes('campaign_unconfirmed') ? ['Cost leaves out a campaign the network has not confirmed'] : []),
    ...(sharing > 1 ? [`Cost and results cover all ${sharing} campaigns that share this tag, so count them once`] : []),
    ...(!results ? ['No inquiry records were supplied'] : ['Inquiries counted through '+results.through]),
    ...(line?.open ? [count(line.open,'inquiry','inquiries')+' still open'] : []),
    ...(line?.outcomeUnknown ? [count(line.outcomeUnknown,'inquiry has','inquiries have')+' no recorded outcome'] : []),
    ...(line?.contributionUnknown ? [count(line.contributionUnknown,kind+' job has',kind+' jobs have')+' no contribution figure yet'] : []),
    ...(unmatched ? [count(unmatched,'inquiry matches','inquiries match')+' no campaign'+won] : []),
  ]
}

function figures({evidence}: CampaignDecision) {
  const {spend,results} = evidence, line = results?.source
  const amounts = (key: 'contributionMicros'|'contributionLessSpendMicros') => line?.money.length
    ? line.money.map(row => row[key] === null ? unknown : money(row[key],row.currency)).join('<br>') : unknown
  const tally = (value?: number|null) => value ?? unknown
  return `<dl>${([
    ['Cost',spend.totals ? spend.totals.map(row => money(row.spendMicros,row.currency)).join('<br>') : unknown],
    ['Inquiries',tally(line?.inquiries)],['Funded jobs',tally(line?.funded)],['Refunded jobs',tally(line?.refunded)],
    ['Contribution so far',amounts('contributionMicros')],['Contribution less cost so far',amounts('contributionLessSpendMicros')],
  ] as const).map(([label,value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`
}

function decision(row: CampaignDecision, tagged: CampaignTag[]) {
  const {window} = row.evidence
  const sharing = tagged.filter(({created}) => created < row.recorded && created < window.to).length
  return `<h3>${calls[row.choice]}</h3>
    <p class="rationale">${escape(row.reasons)}</p>
    ${figures(row)}
    <p class="note">Cost and inquiries from ${escape(window.from)}, before ${escape(window.to)}. ${open(row.evidence,sharing).map(escape).join('. ')}.</p>
    <p class="byline">${escape(row.actor)} · ${when(row.recorded)}${row.revisit ? ' · Look again '+escape(row.revisit) : ''}</p>`
}

/** What became of a purchase whose answer was lost, and the press that closes it. */
function lostText(c: Campaign, now: number) {
  const again = foundAgain(c), {search} = c
  if (again) return `<p><strong>This purchase turned up.</strong> It was closed as lost ${when(again.closedAt)}, and the network named it ${when(again.foundAt)}. ${confirmedStop(c) ? 'It is stopped now.</p>' : `Its cap counts again. If you do not want it, ${c.networkId ? 'stop it here' : 'stop it at the network itself. Its answer does not match the purchase, so Trivet cannot stop it'}.</p>`}`
  if (closedAsLost(c)) return `<p>Closed as lost by ${escape(search!.by)} ${when(search!.closed!)}. Its cap is not counted and what it cost is unknown. Trivet goes on looking, last ${when(search!.last)}. If it turns up, it counts again and you are told here.</p>`
  if (c.networkId || c.pending !== 'create') return ''
  if (search?.found) return '<p>The network named a campaign for this purchase that does not match it. Ask the broker about it. Its cap counts in full.</p>'
  const from = closeFrom(c), ready = from !== null && Date.parse(from) <= now
  return `<p>The network did not confirm the purchase, so it may or may not have been bought. Its cap counts in full. Do not buy it again before this is settled. ${search ? `The network has not known it since ${when(search.first)}. Looked ${count(search.lookups,'time','times')}, last ${when(search.last)}.`
    : 'Trivet looks for it every hour.'}${ready ? '' : from ? ` It can be closed as lost from ${when(from)}.` : ' It can be closed as lost after a day of lookups that found nothing.'}</p>${
    ready ? `<form method="post" action="/app?close=${escape(c.id)}"><button>Close as lost</button> <small>Trivet looks once more first and goes on looking. Its cap no longer counts. Nothing is bought again.</small></form>` : ''}`
}

function section(c: Campaign, decisions: CampaignDecision[], tags: CampaignTag[], now: number, stop?: PersonStop) {
  // A person's own stop has its line. Its saved figures would stand beside newer ones.
  const o = c.observed, [latest,...earlier] = decisions.filter(row => !('stop' in row.evidence))
  const pending = [...new Set([c.pending,o?.pendingChange && 'change'])].filter(op => typeof op === 'string')
  const asked = o?.pendingChange?.set.capMicros, cap = (micros: number) => money(micros,c.spec.currency)
  const tagged = tags.filter(tag => tag.source === c.source && tag.campaign === c.key)
  // A purchase without an answer has its own lines below.
  const unsettled = (op: string) => !c.networkId && op === 'create' ? '' : ` · A ${escape(op)} is not confirmed yet`
  return `<section class="campaign" id="${escape(c.id)}">
    <h2>${escape(c.spec.name)}</h2>
    <p>${escape(c.spec.creative.headline)}<br>${escape(c.spec.creative.body)}</p>
    <p><strong>${!o ? 'Not confirmed by the network' : (stop || c.pending === 'stop') && !confirmedStop(c) ? 'May still be running' : o.status === 'active' && pastEnd(c) ? 'Ended '+escape(o.endDate) : o.status === 'in_review' && !o.review ? 'The network is still checking the ad, so it does not run yet' : delivery[o.status]}</strong>${pending.map(unsettled).join('')}${o?.uncertainty ? ' · The last network answer conflicts with an earlier one' : ''}
      · ${o ? `${cap(o.spentMicros)} spent of a ${cap(c.spec.capMicros)} cap${asked === undefined ? '' : ` · A ${cap(asked)} cap was requested`}${
        o.capMicros === c.spec.capMicros ? '' : ` · The network has a ${cap(o.capMicros)} cap`} · Last read ${when(c.observedAt!)}`
        : `Cap ${cap(c.spec.capMicros)} · Spend unknown`}</p>
    ${stopLine(c,stop)}
    ${lostText(c,now)}
    ${o?.review ? `<p>Network note: ${escape(o.review)}</p>` : ''}
    ${latest ? decision(latest,tagged) : '<p>Your agent has not yet recorded how these ads did, so their results are unknown here.</p>'}
    ${earlier.length ? `<details><summary>Earlier decisions (${decisions.length < decisionsKept ? '' : 'latest '}${earlier.length})</summary>${earlier.map(row => decision(row,tagged)).join('')}</details>` : ''}
  </section>`
}

function commitment(c: Commitment) {
  return `<p>Together, the ${escape(c.currency)} campaigns bought here can cost up to <strong>${money(c.committedMicros,c.currency)}</strong>. ${[
    ...(c.openCampaigns ? [`${money(c.openCapMicros,c.currency)} is the full cap of ${count(c.openCampaigns,'campaign','campaigns')} that can still run.`] : []),
    ...(c.unconfirmedPurchases ? [`${money(c.unconfirmedCapMicros,c.currency)} of it is for ${count(c.unconfirmedPurchases,'purchase','purchases')} the network has not confirmed, which may never have been made.`] : []),
    ...(c.closedCampaigns ? [`${money(c.closedSpentMicros,c.currency)} was spent by ${count(c.closedCampaigns,'ended campaign','ended campaigns')}, last read ${when(c.closedReadSince!)}. A late charge can still add to it.`] : []),
    ...(c.closedAsLost ? [`Not in it: caps of ${money(c.closedAsLost.capMicros,c.currency)} from ${count(c.closedAsLost.campaigns.length,'purchase','purchases')} closed as lost.`] : []),
  ].join(' ')}</p>`
}

/** What the agent bought, decided and measured, for the owner. It reads saved records and calls no network. */
export function campaignsView(campaigns: Campaign[], decisions: CampaignDecision[], commitments: Commitment[], tags: CampaignTag[], proposal: Revision|undefined, next: string|null, elsewhere: MonthLeft|null,
  now: number, turnedUp: Campaign[], note = '', stops: PersonStop[] = []) {
  const left = (micros: number, exact: boolean) =>
    ` After what was bought here, ${micros < 0 ? `the month is <strong>${money(-micros,elsewhere!.currency)} over the limit</strong>`
      : `${exact ? '' : 'at least '}<strong>${money(micros,elsewhere!.currency)}</strong> is left`}, going by spending outside Trivet through ${escape(elsewhere!.through)}.`
  // Saved records cannot split a campaign from an earlier month, so then at most a lowest figure is known.
  const month = new Date(now).toISOString().slice(0,7)
  const atLeast = elsewhere && 'leftAtLeastMicros' in elsewhere ? elsewhere.leftAtLeastMicros : null
  const outside = elsewhere ? `<p>This month, as told to Trivet: ${outsideText(elsewhere,month,elsewhere.currency,rounded)}${
    typeof elsewhere.leftMicros === 'number' ? left(elsewhere.leftMicros,true) : typeof atLeast !== 'number' ? ''
      : (atLeast > 0 ? left(atLeast,false) : '')+` A campaign that began before this month makes what is left ${atLeast > 0 ? 'uncertain' : 'unknown'} on this page. Your agent can read it.`
    } <a href="/app?budget=${escape(elsewhere.budgetId)}">Open the draft it comes from</a>${
    elsewhere.notCounted ? ` ${escape(elsewhere.notCounted.says)}` : ''}</p>`
    // Someone who planned an earlier month looks here for the new one.
    : proposal && proposal.month < month ? `<p>What is left of ${month} is not shown, because no budget draft says yet what is spent outside Trivet that month. The latest draft is for ${escape(proposal.month)}. Your agent can save one.</p>` : ''
  if (!campaigns.length) return '<h1 class="draft-title">Campaigns</h1><p>No campaigns bought through Trivet yet. Ads you run yourself at Meta, Google or another ad company are not listed here. See and stop them there.</p>'+outside
  return `<h1 class="draft-title">Campaigns</h1>
    ${note ? `<p role="status"><strong>${escape(note)}</strong></p>` : ''}
    ${turnedUp.map(c => `<p role="status"><strong>A purchase closed as lost has turned up: <a href="/app?campaigns=${escape(c.id)}#${escape(c.id)}">${escape(c.spec.name)}</a>.</strong> It may be running and costing money. Its cap of ${money(c.spec.capMicros,c.spec.currency)} counts again.</p>`).join('')}
    <p class="overline">Figures as Trivet last read them, rounded to two decimals. A decision shows the figures from the day it was made.</p>
    ${commitments.map(commitment).join('')}${outside}
    ${proposal ? `<p><a href="/app?budget=${escape(proposal.id)}">Latest budget proposal and the reasons for it</a> · ${escape(proposal.month)} · ${escape(proposedAmount(proposal))}</p>` : ''}
    ${campaigns.map(c => section(c,decisions.filter(row => row.campaign === c.id),tags,now,stops.find(stop => stop.campaign === c.id))).join('')}
    ${next ? `<p><a href="/app?campaigns&amp;after=${escape(next)}">Older campaigns</a></p>` : ''}`
}
