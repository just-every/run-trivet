import { row } from './paper'

const jobs = ['Spend from a file','Fetch the spend','Pause a campaign','Buy or change ads']
const card = (name:string, answers:string[], note:string) => `<section class="network"><h3>${name}</h3>
  <dl>${jobs.map((job,i)=>row(job,answers[i])).join('')}</dl><p>${note}</p></section>`

/** What Trivet does at each ad network. src/trivet/adbuy/providers.ts decides which ones it can reach. */
export const networks = (repository:string) => `<section class="networks">
  <h2>What works at each ad network.</h2>
  <p>Trivet can’t buy ads at Google, Meta or Microsoft directly. Your ads keep running there, under your own login.</p>
  <div class="cards">
    ${card('Google Ads',['Yes','After set-up','After set-up','No'],
      'Your agent can fetch spend once you connect a Google Cloud project and give your consent at Google. Pausing one campaign also needs a second login with edit rights, and an agent linked through a Run Edit Run Business. Both have been tested only against a simulated Google so far.')}
    ${card('Meta Ads',['Yes','No','No','No'],'The monthly campaign table goes in as Ads Manager exports it, with <a href="/docs/exports#meta-ads-manager">these columns</a>. The form still speaks only of Google, but it reads Meta’s table too.')}
    ${card('Microsoft Ads',['Yes','No','No','No'],'Rename the columns of your report to <a href="/docs/exports#google-ads">the ones Trivet reads</a>.')}
    ${card('An ad broker',['No','Yes','Yes','Yes'],
      `A service that speaks <a href="${repository}/blob/main/docs/campaigns.md#the-network-interface">Trivet’s open interface</a>. None comes with Trivet, so you would have to find or build one. Your agent can then buy ads, each within a spending cap. Tested only against a simulated broker so far.`)}
  </div>
  <div class="people">
    <div><h3>What needs you</h3>
      <p>The ad account, its bills and any identity check stay between you and the network.</p>
      <p>When an agent wants a new campaign or a higher cap, it waits for your yes, unless you change that rule. The page for that yes says whether the ads will run, their dates and the most they can cost. Restarting a paused ad within a cap you approved does not wait.</p>
      <p>You can stop an ad that was bought through Trivet yourself, with one press and without an agent. Trivet says “stopped” only once the broker says so. Until then it tells you the ad may still be running and tries again every hour. Ads you buy at a network directly aren’t listed here. <a href="/docs/stop-an-ad">Stop an ad yourself</a></p>
      <p>If the broker’s answer to a purchase gets lost, Trivet says so and looks for it every hour. After a day without a trace you can close it as lost. Trivet keeps looking.</p></div>
    <div><h3>An AI agent is optional</h3>
      <p>Everything in the November example you can do by hand. Trivet has no AI of its own.</p>
      <p>If you already use an agent such as Claude Code or Codex, you can make it a key in Trivet and stop it at any time. Trivet lists what agents did and what it refused, and one button pauses them all. That doesn’t stop ads that are already running. Your agent can compare a month and draft budgets. Saving months for you, or bringing in up to two years of past ones with about 40,000 sales rows in one go, needs a wider key made in the terminal. <a href="/docs/connect-agent">Connect your agent</a></p></div>
  </div>
</section>`
