import { escape, startLine, type RunData } from '../base/run-site'
import { site } from './shell'

const actions = `<p class="alternative">100% free, open source alternative to <b>Optmyzr</b>, <b>Adalysis</b> and <b>Opteo</b></p>
  <div class="actions"><a class="start" href="/run">Run Trivet →</a><a href="/docs">Read the docs</a></div>`
const support = "Your agent traces each campaign's spend to qualified leads and cash collected, then records where the next dollar goes."
const book = `<figure class="book">
  <figcaption><span>Free templates · 23 conversions · 0 qualified</span><span>Payroll integrations · 5 qualified · 2 won</span></figcaption>
  <img src="/paper/book.png" alt="23 people carry away free templates. Five reach discovery on the opposite page." fetchpriority="high">
  <b class="door">discovery</b><b class="cash">$800.00 collected</b>
</figure>`

const tick = `<svg class="tick" viewBox="0 0 32 32" aria-hidden="true"><path fill="#e8592c" d="M2 17Q4 12 11 21Q24 3 31 2L12 29Q8 29 2 17"/></svg><span class="sr"> checked</span>`
const row = (label:string, value:string) => `<div><dt>${label}</dt><dd>${value}</dd></div>`
const campaign = (name:string, values:string[]) => `<section class="receipt"><h3>${name}</h3>
  <dl>${['Spend','Reported conversions','Qualified leads','Won deals','Collected net','Per qualified lead']
    .map((label,i)=>row(label,values[i])).join('')}</dl></section>`

const gap = `<section class="gap">
  <strong class="stamp">Example · November 2026</strong>
  <div class="side"><h2>23 form fills.<br>0 buyers.</h2>
  <p>Your agent sets each campaign's spend beside its sales-qualified leads, won deals and cash collected.</p></div>
  ${campaign('Payroll integrations',['$500.00','7','5','2','$800.00','$100.00'])}
  ${campaign('Free templates',['$225.00','23','<span class="ring">0<span class="sr"> none qualified</span></span>','0','$0.00','—<span class="sr"> unavailable</span>'])}
</section>`

const flags = ['Tue Nov 3 · search','Fri Nov 6 · demo form','Thu Nov 19 · qualified','Tue Dec 1 · paid $100.00','refund $20.00']
const sale = `<section class="sale">
  <div class="side right"><h2>One sale,<br>counted once.</h2>
    <p>Two contacts on one deal, one payment: $100.00 paid, $20.00 refunded, $80.00 net.</p></div>
  <figure class="stage"><img src="/paper/stage.png" alt="Two contacts carry a single folder to one payment.">
    <ol>${flags.map((label,i)=>`<li><b aria-hidden="true">${i+1}</b><span>${label}</span></li>`).join('')}</ol>
    <strong>$80.00 net</strong></figure>
</section>`

const tie = `<section class="tie">
  <div class="side"><h2>Nothing quietly disappears.</h2>
  <p>Spend is checked against the account total.</p><p>Trivet won't guess a campaign. It names what's missing.</p></div>
  <h3>Spend</h3><dl>${row('Account total','$725.00'+tick)}${row('Campaigns','$725.00')}${row('Difference','$0.00'+tick)}</dl>
  <h3>Cash, net</h3><dl>${row('Matched','$800.00')}</dl>
  <aside><strong>Unresolved <span>$180.00</span></strong>1 won deal<mark>no click mapping</mark></aside>
</section>`

const call = `<section class="call">
  <div class="side right"><h2>A decision with a name and a date.</h2>
  <p>Your agent records the call, its reasons and who made it. Recording it changes no ads.</p></div>
  <strong class="stamp">DECISION · Thu Dec 3, 2026</strong>
  <p><b>Retain Payroll integrations</b>1.6× matched return</p>
  <p><b>Pause Free templates</b>0 qualified leads</p>
  <p><b>Collect better data on the $180.00</b>no click mapping</p>
  <mark>Revisit Mon Jan 11, 2027</mark>
  <div class="signature"><span aria-hidden="true">Dana Ortiz</span><span class="sr">Dana Ortiz, </span>marketing lead</div>
</section>`

export function homeHtml(data: RunData) {
  return site('Trivet · Which campaign earned another dollar?',support,`
    <section class="hero"><h1>Which campaign<br>earned another<br>dollar?</h1>
    <div class="pitch"><p>${support}</p>${actions}</div>${book}</section>
    <article class="strip" aria-label="November close">${gap}${sale}${tie}${call}</article>
    <section class="install"><div><h2>Two exports,<br>no ad login.</h2>
      <p>It runs on your computer. Hand your agent a Google Ads export and a sales-and-payments CSV.</p></div>
      <div class="tape"><code tabindex="0">${escape(startLine(data))}</code><button class="start" hidden>Copy</button><span class="sr" role="status"></span></div>
    </section>
    <section class="closing"><figure class="coin"><img src="/paper/coin.png" alt="">
      <b>No new spend</b><figcaption>Private proposal · spend and results unmeasured</figcaption></figure>
      <h2>Start before the first campaign.</h2>
      <p>No ad history yet? Your agent drafts a private first budget, and it can say “No new spend.”</p>${actions}
    </section>`)
}
