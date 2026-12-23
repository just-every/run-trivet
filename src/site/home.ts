import { escape, startLine, type RunData } from '../base/run-site'
import { networks } from './networks'
import { row } from './paper'
import { site } from './shell'

const actions = `<p class="alternative">Free when you run it yourself, and open source. An alternative to the monthly reports in <b>Optmyzr</b>, <b>Adalysis</b> and <b>Opteo</b>. It doesn’t tune bids or suggest keywords.</p>
  <div class="actions"><a class="start" href="/run">Run Trivet →</a><a href="/docs">Read the docs</a></div>`
const support = 'Put a month of ad spend beside your own sales records. See what each campaign cost, the leads and cash you can trace to it, and what you can’t.'
const book = `<figure class="book">
  <figcaption><span>Free templates · 23 conversions · no match in sales</span><span>Payroll integrations · 5 qualified · 2 won</span></figcaption>
  <img src="/paper/book.png" alt="23 people carry away free templates. On the opposite page five people walk through a door marked qualified." fetchpriority="high">
  <b class="door">qualified</b><b class="cash">$800.00 collected</b>
</figure>`

const tick = `<svg class="tick" viewBox="0 0 32 32" aria-hidden="true"><path fill="#e8592c" d="M2 17Q4 12 11 21Q24 3 31 2L12 29Q8 29 2 17"/></svg><span class="sr"> checked</span>`
const campaign = (name:string, values:string[]) => `<section class="receipt"><h3>${name}</h3>
  <dl>${['Spend','Reported conversions','Qualified leads','Won deals','Collected net','Per qualified lead']
    .map((label,i)=>row(label,values[i])).join('')}</dl></section>`

// The workspace shows a dash, never 0, for a campaign that no sales record can be matched to.
const unmatched = '—<span class="sr"> unknown</span>'
const gap = `<section class="gap">
  <strong class="stamp">Example · November 2026</strong>
  <div class="side"><h2>23 conversions.<br>No buyer found.</h2>
  <p>The 23 is the ad platform’s own count. The sales records hold no qualified lead or payment from that campaign, so Trivet shows a dash. No match isn’t the same as zero.</p><p>“Qualified” means a lead that meets a rule you write down yourself.</p></div>
  ${campaign('Payroll integrations',['$500.00','7','5','2','$800.00','$100.00'])}
  ${campaign('Free templates',['$225.00','23',`<span class="ring">${unmatched}</span>`,unmatched,unmatched,unmatched])}
</section>`

const flags = ['Tue Nov 3 · ad click','Thu Nov 19 · qualified','Mon Nov 30 · won','Tue Dec 1 · paid $100.00','refund $20.00']
const sale = `<section class="sale">
  <div class="side right"><h2>One sale,<br>counted once.</h2>
    <p>Two contacts share one deal and one payment. Trivet counts the payment once and takes off the $20.00 refund that came a day later.</p><p>The dates come from your sales file, and Trivet counts by them. Its own list shows the click, deal and amount of each row, without the dates.</p></div>
  <figure class="stage"><img src="/paper/stage.png" alt="Two contacts carry a single folder to one payment.">
    <ol>${flags.map((label,i)=>`<li><b aria-hidden="true">${i+1}</b><span>${label}</span></li>`).join('')}</ol>
    <strong>$80.00 net</strong></figure>
</section>`

const tie = `<section class="tie">
  <div class="side"><h2>Nothing quietly disappears.</h2>
  <p>Campaign spend is checked against the account total you type in.</p><p>Trivet won’t guess a campaign. A sale whose click names none stays listed as unresolved, with the reason.</p><p>Correct a file later and Trivet saves a new version. The old one stays.</p></div>
  <h3>Spend</h3><dl>${row('Account total','$725.00'+tick)}${row('Campaigns','$725.00')}${row('Difference','$0.00'+tick)}</dl>
  <h3>Cash, net</h3><dl>${row('Matched','$800.00')}${row('Of known cash','81.6%')}</dl>
  <aside><strong>Unresolved <span>$180.00</span></strong>1 won deal<mark>Missing click mapping</mark></aside>
</section>`

const call = `<section class="call">
  <div class="side right"><h2>Trivet advises.<br>You decide.</h2>
  <p>November’s clicks can still turn into sales for 90 days, so Trivet advises no extra spend yet. It never claims that the ads caused a sale.</p>
  <p>You choose for each campaign: retain, pause, a bounded experiment, which is a small test with limits, or collect better data. Your choice then takes the place of the advice, which stays in the version before.</p>
  <p>Trivet keeps your reasons, who decided and when to look again, and puts them in a CSV with the figures. Recording it changes no ads.</p></div>
  <strong class="stamp">DECISION · Thu Dec 3, 2026</strong>
  <p class="advice"><b>Trivet’s advice</b><span>Add no spend. Let the sales window close.</span></p>
  <p class="choice"><b>Retain</b>Payroll integrations · 1.60× return</p>
  <p class="choice"><b>Pause</b>Free templates · no match in sales</p>
  <p><b>Reasons</b>$800.00 came back on $500.00 of ads. For the other we found no buyer.</p>
  <mark>Revisit Mon Jan 11, 2027</mark>
  <div class="signature"><span aria-hidden="true">Owner</span>Recorded by Owner</div>
</section>`

export function homeHtml(data: RunData) {
  return site('Trivet · Which campaign earned another dollar?',support,`
    <section class="hero"><h1>Which campaign<br>earned another<br>dollar?</h1>
    <div class="pitch"><p>${support}</p>${actions}</div>${book}</section>
    <article class="strip" aria-label="November close">${gap}${sale}${tie}${call}</article>
    ${networks(escape(data.repository))}
    <section class="install"><div><h2>Two files,<br>no ad login.</h2>
      <p>A month’s report from Google Ads or Meta Ads, and your sales as a CSV.</p></div>
      <div><div class="tape"><code tabindex="0">${escape(startLine(data))}</code><button class="start" hidden>Copy</button><span class="sr" role="status"></span></div>
      <p>Trivet runs on your own computer: a Mac, Linux, or Windows with WSL2, which runs Linux inside Windows. You paste this line into a terminal, with git installed.</p>
      <p>The sales file is your part of the work: a row for each lead or payment, with its dates and the ID of the campaign it came from. <a href="/docs/exports">See the columns</a></p>
      <p>You also type in the account’s ID and total spend, the dates, and your rule for a qualified lead.</p></div>
    </section>
    <section class="closing"><figure class="coin"><img src="/paper/coin.png" alt="">
      <b>No new spend</b><figcaption>Private proposal · spend and results unmeasured</figcaption></figure>
      <h2>Start before the first campaign.</h2>
      <p>No ad history yet? An AI agent of your own can draft a private first budget here, and it can say “No new spend.”</p>${actions}
    </section>`)
}
