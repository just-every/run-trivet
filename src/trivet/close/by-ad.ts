import { byAd, type Account, type Ad } from '../decision/by-ad.ts'
import type { lookBack } from '../decision/look-back.ts'
import { campaignLabel, escape, monthLabel, rounded } from './format.ts'

const labels = ['Spend', 'Qualified', 'Won', 'Received', 'Still owed', 'Return']
const inMonths = (count: number) => `${count} ${count === 1 ? 'month' : 'months'}`
const times = (value: number) => value.toFixed(2) + '×'

function row(ad: Ad, label: string, money: (micros: number) => string) {
  const known = (value: number | null, show: (value: number) => string = String) => value === null ? '—' : show(value)
  const could = ad.returnAtMost !== null && ad.returnAtMost > (ad.returnOnSpend ?? 0) ? ` <small>up to ${times(ad.returnAtMost)}</small>` : ''
  const cells = [money(ad.spendMicros) + (ad.spendIncomplete ? ' <small>costs missing</small>' : ''), known(ad.qualified), known(ad.won),
    known(ad.receivedMicros, money), known(ad.owedMicros, money), known(ad.returnOnSpend, times) + could]
  return `<tr><th scope="row">${escape(label)}${ad.formerNames ? ` <small>earlier ${escape(ad.formerNames.join(', '))}</small>` : ''} <small>${inMonths(ad.months.length)}. ${escape(ad.says)}</small></th>${cells.map((cell, i) =>
    `<td data-label="${labels[i]}">${cell}</td>`).join('')}</tr>`
}

function table({ account, currency, from, to, months, nameNoAd, ads, says }: Account, several: boolean) {
  const money = rounded(currency), label = campaignLabel(ads)
  const none = ['—', String(nameNoAd.qualified), String(nameNoAd.won), money(nameNoAd.receivedMicros), money(nameNoAd.owedMicros), '—']
  return `${several ? `<h2>Account ${escape(account)} · ${escape(currency)}</h2>` : ''}
    <p>${monthLabel(from)} to ${monthLabel(to)}, ${months} saved ${months === 1 ? 'month' : 'months'}.</p>
    <p class="warning"><strong>${escape(says)}</strong></p>
    <div class="scroll" tabindex="0"><table class="by-ad"><thead><tr><th>Ad</th>${labels.map(name => `<th>${name}</th>`).join('')}</tr></thead><tbody>
    ${ads.map(ad => row(ad, label(ad), money)).join('')}
    ${nameNoAd.qualified || nameNoAd.won || nameNoAd.receivedMicros ? `<tr><th scope="row">No ad named <small>These belong to an ad above, or to none.</small></th>${none.map((cell, i) => `<td data-label="${labels[i]}">${cell}</td>`).join('')}</tr>` : ''}
    </tbody></table></div>`
}

/** Every saved month as it stands now, added up for each ad. */
export function byAdView({ from, to, complete, months }: Awaited<ReturnType<typeof lookBack>>) {
  const accounts = byAd(months)
  return `<h1>All months by ad</h1>
    <p class="lede">What each ad cost and brought over the saved months, as they stand now. The month that is still running is not in it.</p>
    <article class="panel"><form class="months" method="get" action="/app"><input type="hidden" name="ads">
      <label>From<input type="month" name="from" value="${escape(from)}" required></label><label>To<input type="month" name="to" value="${escape(to)}" required></label>
      <button class="secondary">Show these months</button></form>
    ${complete ? '' : '<p class="warning"><strong>There are more saved months than this page can add up. Choose fewer.</strong></p>'}
    ${!accounts.length ? '<p>No saved month in this time.</p>' : complete ? accounts.map(account => table(account, accounts.length > 1)).join('') : ''}
    <p class="note">Orders and money count in the month in which the customer first wrote. Received is less refunds. Still owed is what those customers have not paid yet, as far as the sales file shows. Return divides received by spend. “Up to” is the return if every order without an ad in those months were this ad’s. A dash means nobody knows.</p></article>`
}
