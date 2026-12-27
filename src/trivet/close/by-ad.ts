import { byAd, isOpen, type Account, type Ad } from '../decision/by-ad.ts'
import type { lookBack } from '../decision/look-back.ts'
import { amount, campaignLabel, escape, monthLabel, rounded } from './format.ts'

const labels = ['Spend', 'Qualified', 'Won', 'Received', 'Still owed', 'Return']
const inMonths = (count: number) => `${count} ${count === 1 ? 'month' : 'months'}`
const times = (value: number) => value.toFixed(2) + '×'

/** Money in another currency stands beside the sum, because nobody can add the two up. */
const beside = (other: Ad['otherReceived']) => (other ?? []).map(({ currency, micros }) => ` <small>and ${amount(currency ?? '')(micros)}</small>`).join('')

/** Whether the return can be more than the figure shown for it. A range says that by itself. */
const canRise = (ad: Ad) => !isOpen(ad) && ad.returnAtMost !== null && ad.returnAtMost > (ad.returnOnSpend ?? 0)

/** The return of an ad if what is counted for it is not the least it brought. */
function between({ returnAtLeast: least, returnAtMost: most, receivedAtLeastMicros, receivedAtMostMicros }: Ad) {
  if (least !== null && most !== null) return `${times(least)} to ${times(most)}`
  return least !== null ? `${times(least)} <small>or more</small>` : most !== null ? `${times(most)} <small>or less</small>` : receivedAtLeastMicros === null && receivedAtMostMicros === null ? '— <small>in doubt</small>' : '—'
}

function row(ad: Ad, label: string, money: (micros: number) => string) {
  const known = (value: number | null, show: (value: number) => string = String) => value === null ? '—' : show(value)
  const later = ad.owedMicros && ad.returnOncePaid !== null ? ` <small>${times(ad.returnOncePaid)} once paid</small>` : ''
  const could = canRise(ad) ? ` <small>up to ${times(ad.returnAtMost!)}</small>` : ''
  const cells = [money(ad.spendMicros) + (ad.spendIncomplete ? ' <small>costs missing</small>' : ''), known(ad.qualified), known(ad.won),
    known(ad.receivedMicros, money) + (isOpen(ad) && ad.receivedMicros !== null ? ' <small>counted so far</small>' : '') + beside(ad.otherReceived), known(ad.owedMicros, money) + (ad.owedInDoubt && ad.owedMicros !== null ? ' <small>without orders in doubt</small>' : ''),
    isOpen(ad) ? between(ad) : known(ad.returnOnSpend, times) + later + could]
  return `<tr><th scope="row">${escape(label)}${ad.formerNames ? ` <small>earlier ${escape(ad.formerNames.join(', '))}</small>` : ''} <small>${inMonths(ad.months.length)}. ${escape(ad.says)}</small></th>${cells.map((cell, i) =>
    `<td data-label="${labels[i]}">${cell}</td>`).join('')}</tr>`
}

function table({ account, currency, from, to, months, nameNoAd, noAdBrought, ads, says }: Account, several: boolean) {
  const money = rounded(currency), label = campaignLabel(ads), some = (row: typeof noAdBrought) => row && (row.qualified || row.won || row.receivedMicros || row.otherReceived)
  const open = some(nameNoAd) || nameNoAd.inDoubt || ads.some(ad => ad.otherReceived || ad.owedInDoubt || isOpen(ad))
  const rest = (name: string, note: string, row: typeof noAdBrought) => row && some(row) ? `<tr><th scope="row">${name} <small>${note}</small></th>${
    ['—', String(row.qualified), String(row.won), (row.receivedMicros === null ? '—' : money(row.receivedMicros)) + beside(row.otherReceived), row.owedMicros === null ? '—' : money(row.owedMicros), '—'].map((cell, i) => `<td data-label="${labels[i]}">${cell}</td>`).join('')}</tr>` : ''
  return `${several ? `<h2>Account ${escape(account)} · ${escape(currency)}</h2>` : ''}
    <p>${monthLabel(from)} to ${monthLabel(to)}, ${months} saved ${months === 1 ? 'month' : 'months'}.</p>
    <p${open ? ' class="warning"' : ''}><strong>${escape(says)}</strong></p>
    <div class="scroll" tabindex="0"><table class="by-ad"><thead><tr><th>Ad</th>${labels.map(name => `<th>${name}</th>`).join('')}</tr></thead><tbody>
    ${ads.map(ad => row(ad, label(ad), money)).join('')}
    ${rest('No ad named', 'These belong to an ad above, or to none.', nameNoAd)}
    ${rest('Came without an ad', 'Recommended, for example. The sales file says so.', noAdBrought)}
    </tbody></table></div>`
}

/** Every saved month as it stands now, added up for each ad. */
export function byAdView({ from, to, complete, months, imports }: Awaited<ReturnType<typeof lookBack>>) {
  // Each import repeats what is still true of the files, so the newest one speaks for them.
  const accounts = byAd(months), notes = imports?.at(-1)?.notes, any = (is: (ad: Ad) => boolean) => accounts.some(({ ads }) => ads.some(is))
  return `<h1>All months by ad</h1>
    <p class="lede">What each ad cost and brought over the saved months, as they stand now. The month that is still running is not in it.</p>
    <article class="panel"><form class="months" method="get" action="/app"><input type="hidden" name="ads">
      <label>From<input type="month" name="from" value="${escape(from)}" required></label><label>To<input type="month" name="to" value="${escape(to)}" required></label>
      <button class="secondary">Show these months</button></form>
    ${complete ? '' : '<p class="warning"><strong>There are more saved months than this page can add up. Choose fewer.</strong></p>'}
    ${!accounts.length ? '<p>No saved month in this time.</p>' : complete ? accounts.map(account => table(account, accounts.length > 1)).join('') : ''}
    ${notes ? `<p><strong>Noted with the files:</strong> ${escape(notes)}</p>` : ''}
    <p class="note">Orders and money count in the month in which the customer first wrote. Received is less refunds. Still owed is what those customers have not paid yet, as far as the sales file shows. Return divides received by spend, and “once paid” adds what is still owed. ${
      any(canRise) ? '“Up to” is the return if every order without an ad in those months, and all money in doubt that can be this ad’s, were its own. ' : ''}${
      any(isOpen) ? '“Counted so far” leaves out a payment or refund that is in doubt or names no ad. The return is then the least and the most it can be. ' : ''}${
      accounts.some(({ nameNoAd }) => nameNoAd.inDoubt) ? 'Figures in doubt are in no sum. ' : ''}A dash means nobody knows.</p></article>`
}
