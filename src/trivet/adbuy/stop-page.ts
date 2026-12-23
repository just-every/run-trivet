import { escape, rounded } from '../close/format.ts'
import { atTheNetwork, confirmedStop, mayAllow, type PersonStop, type StopReason, type StopRole } from './stop.ts'
import { closedAsLost, highestCap, pastEnd, type Campaign } from './store.ts'

const when = (iso: string, to = 16) => `<time datetime="${escape(iso)}">${escape(iso.replace('T',' ').slice(0,to))} UTC</time>`
const link = (c: Campaign, text: string, look = '') => `<a${look} href="/app?stop=${escape(c.id)}">${text}</a>`

/** Last read as paused, under review, rejected or not begun, with nothing unanswered. It costs nothing now and can still start. */
const waits = ({observed: o, pending}: Campaign, today: string) => Boolean(o && !pending && !o.uncertainty && (o.status !== 'active' || o.startDate && o.startDate > today))
const dayOf = (now: number) => new Date(now).toISOString().slice(0,10)
/** The ads that can still cost money, newest first and those that run now before the others: everything the network has not called stopped,
 * except what is closed as lost or over. */
export function notStopped(rows: Campaign[], now: number) {
  const open = rows.filter(row => !confirmedStop(row) && !closedAsLost(row) && !(pastEnd(row) && !row.pending)).reverse(), waiting = open.filter(row => waits(row,dayOf(now)))
  return {running:open.filter(row => !waiting.includes(row)),waiting}
}

/** On the page Trivet opens with: the way to them. */
export function runningLine(rows: Campaign[], stops: PersonStop[], now: number) {
  const {running,waiting} = notStopped(rows,now), isAsked = (row: Campaign) => stops.some(stop => stop.campaign === row.id)
  const asked = [...running,...waiting].filter(isAsked), rest = running.filter(row => !isAsked(row)), later = waiting.filter(row => !isAsked(row))
  const some = (list: Campaign[], one: string, many: string) => list.length === 1 ? `${escape(list[0].spec.name)} ${one}` : `${list.length} ${asked.length ? 'other ' : ''}ads ${many}`
  const says = [...(rest.length ? [some(rest,'can run and cost money now.','can run and cost money now.')] : []),
    ...(later.length ? [some(later,'does not run now, but is not stopped.','do not run now, but are not stopped.')] : [])]
  return asked.map(row => `<p class="running"><strong>${escape(row.spec.name)} may still be running.</strong> A stop was asked for, and the network has not confirmed it. ${link(row,'See what to do now')}</p>`).join('')
    +(says.length ? `<p class="running"><strong>${says.join(' ')}</strong> <a href="/app?campaigns">See or stop ${rest.length+later.length === 1 ? 'it' : 'them'}</a></p>` : '')
}

/** On the Campaigns page, for each ad: the way to stop it, or how far a stop has come. */
export function stopLine(c: Campaign, stop?: PersonStop) {
  if (confirmedStop(c)) return stop ? `<p>Stopped by the ${escape(stop.role)}, ${escape(stop.by)}, asked for ${when(stop.at)}. ${link(c,'About this stop')}</p>` : ''
  if (stop) return `<p role="status"><strong>The ${escape(stop.role)} asked to stop this ad ${when(stop.at)}. The network has not confirmed it, so it may still be running.</strong> ${link(c,'See what to do now')}</p>`
  if (closedAsLost(c) || pastEnd(c) && !c.pending) return ''
  return `<p>${link(c,'Stop this ad',` class="secondary" aria-label="Stop this ad: ${escape(c.spec.name)}"`)}</p>`
}

const reasons: Record<StopReason, string> = {
  silent: 'The ad network did not answer.',
  refused: 'The ad network refused the stop.',
  token: 'The ad network no longer accepts Trivet’s access token. Whoever set up Trivet has to replace it.',
  not_connected: 'No ad network is connected to Trivet, so it cannot send the stop.',
  other_connection: 'This ad was bought over a different network connection than the one Trivet has now, so it cannot send the stop.',
  not_found: 'The ad network does not know this ad under its ID.',
  not_stopped: 'The ad network answered, but still does not show the ad as stopped.',
  conflict: 'The ad network’s answers about this ad contradict each other.',
}

/** The press is only seconds old and its first try has not ended. */
export const firstTry = (stop: PersonStop, now: number) => !stop.last && !stop.confirmed && !stop.reopened && now-Date.parse(stop.at) < 9e4

/** The page of one ad's stop. It reads saved records. Only the network's own answer makes it say stopped. */
export function stopView(c: Campaign, stop: PersonStop | undefined, by: {id: string; role: StopRole}, now: number, mails: boolean) {
  const o = c.observed, money = (micros: number) => escape(rounded(c.spec.currency)(micros))
  const cap = highestCap(c), left = cap-(o?.spentMicros ?? 0), stopped = confirmedStop(c)
  const spent = o ? `<strong>${money(o.spentMicros)}</strong> by the last read, ${when(c.observedAt!)}.${stopped ? '' : ' What it spent since is not in it.'}` : '<strong>Unknown.</strong> The network has not confirmed this purchase yet.'
  const fields = [
    ['Ad',`<strong>${escape(c.spec.name)}</strong><br>${escape(c.spec.creative.headline)}<br>${escape(c.spec.creative.body)}`],
    ['Spent so far',spent],
    ['Can still be charged',stopped ? 'Only what ran before the network stopped it. The network can report that some days late.'
      : `Up to <strong>${money(left)}</strong> more, which is the rest of its ${money(cap)} cap, for as long as it runs. Once the network has stopped it, only what ran before that.`],
  ].map(([label,value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')
  const facts = `<dl class="stop-facts">${fields}</dl>`
  const press = (text: string) => `<form method="post" action="/app?stop=${escape(c.id)}"><button class="stop">${text}</button></form>`
  const head = (title: string) => `<p><a href="/app?campaigns=${escape(c.id)}#${escape(c.id)}">Campaigns</a></p><h1 class="draft-title">${title}</h1>`
  if (stopped) return `${head('This ad is stopped')}
    <p role="status"><strong>The network said so, last ${when(c.observedAt!)}.</strong> ${stop ? `Asked for by ${escape(stop.by)} (${escape(stop.role)}) ${when(stop.at)}. ` : ''}Trivet does not start it again.</p>
    ${facts}
    ${!stop ? '' : stop.again ? `<p>Buying a new copy of it was allowed by ${escape(stop.again.by)} (${escape(stop.again.role)}) ${when(stop.again.at)}. Your company rules still decide about each purchase.</p>`
      : `<p>Your agent sees that a person stopped it. It cannot buy a copy on its own. A copy has the same name, the same campaign tag in its web address, or the same words for the same page. An ad with a new name and new words is a new ad, and your company rules decide about it.</p>
      ${mayAllow(stop,by) ? `<form method="post" action="/app?stop=${escape(c.id)}&amp;again"><button class="secondary">Allow agents to buy a new copy</button> <small>Nothing starts now. Your company rules still decide about each new purchase.</small></form>`
        : `<p>Only ${escape(stop.by)} or the owner can allow a new copy.</p>`}`}`
  if (!stop) return `${head('Stop this ad?')}
    ${facts}
    ${pastEnd(c) ? `<p>Its last day was ${escape(o!.endDate)}, so it should not be running.</p>` : ''}
    ${!c.networkId && c.search?.found ? `<p><strong>The network’s answer does not match this purchase, so Trivet cannot stop it now.</strong> ${escape(atTheNetwork(c))} If you also press below, Trivet looks every hour and stops it as soon as it can.</p>` : ''}
    ${press('Stop this ad now')}
    <p>This is final: a stopped ad cannot be started again, only bought anew. The stop also works while agents are paused. Other ads go on.</p>
    <p><a href="/app?campaigns=${escape(c.id)}#${escape(c.id)}">Leave it running</a></p>`
  const trying = firstTry(stop,now)
  return `${head(trying ? 'Stopping this ad' : 'This ad may still be running')}
    <p role="status"><strong>${trying ? 'The stop is on its way. Until the network confirms it, the ad may still be running.' : stop.confirmed || stop.reopened ? 'The network had said that it was stopped, but its latest answers do not agree with that.' : 'The network has not confirmed the stop.'}</strong> Asked for by ${escape(stop.by)} (${escape(stop.role)}) ${when(stop.at)}.${
      stop.last ? ` The last try ended ${when(stop.last.at,19)}. ${escape(reasons[stop.last.why])}` : ''}</p>
    ${trying ? '<p>This page looks again by itself.</p>' : `<p><strong>To be sure now:</strong> ${escape(atTheNetwork(c))}</p>
    <p>As long as Trivet is running, it tries again every hour, also while agents are paused${mails ? `, and writes to ${escape(stop.by)} when it is stopped` : ''}. Until then no agent can change this ad.</p>
    ${press('Try again now')}`}
    ${facts}`
}
