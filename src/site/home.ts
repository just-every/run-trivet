import { iconHead } from '../base/icon-head'
import { escape, type RunData } from '../base/run-site'
import { identity } from '../identity'
import { homeStyles } from './home-styles'
import { matchedRecords } from './matched-records'

const campaign = `<figure id="campaign-example">
  <div class="example rail">
    <table class="campaign-table" aria-label="April 2025 campaign comparison. Payroll integrations reported seven conversions. Five qualified leads and two won deals matched.">
      <caption>Example · April 2025</caption>
      <thead>
        <tr>
          <th scope="col">Campaign</th>
          <th scope="col">Reported conversions</th>
          <th scope="col">Qualified</th>
          <th scope="col">Won</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">Payroll integrations</th>
          <td><span class="label" aria-hidden="true">Reported conversions</span><span>7</span></td>
          <td><span class="label" aria-hidden="true">Qualified</span><span>5</span></td>
          <td>
            <span class="label" aria-hidden="true">Won</span>
            <span class="won"><span>2</span><svg class="rays" aria-hidden="true" focusable="false" viewBox="0 0 50 55">
              <path d="M8 26L14 7M21 33L36 17M28 43L46 38" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>
            </svg></span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <div class="art">${matchedRecords}</div>
  <figcaption class="rail">
    <span class="wide">This campaign matched five qualified leads and two won deals. Another campaign reported 23 conversions and had no matched qualified leads in the same records.</span>
    <span class="phone">Five qualified leads matched this campaign. Another reported 23 conversions with no matched qualified leads.</span>
  </figcaption>
</figure>`

const proposal = `<section id="proposal">
  <h2>Start with a proposal</h2>
  <p>Ask your paired agent to save a private draft, even before you have an ad account.
    <span class="wide">Open <strong>Budget drafts</strong> to see the proposed amount, the reason and earlier versions.</span>
    <span class="phone">See the amount, reason and earlier versions in <strong>Budget drafts</strong>.</span>
  </p>
  <div class="draft" role="group" aria-label="April 2027 private proposal. Revision two recommends no new spend. Actual spend and results are unmeasured.">
    <div class="date">Example · April 2027</div>
    <div>Private proposal · <span>Current · Revision 2</span></div>
    <div class="decision">Proposed new spend · <strong>No new spend</strong></div>
    <div>Actual spend unmeasured<span class="wide"> · </span><span class="result">Results unmeasured</span></div>
    <div>Revisit April 12</div>
  </div>
  <p>
    <span class="wide">The draft is a recommendation. Saving it can’t start an ad or authorise spending.</span>
    <span class="phone">Saving a draft can’t start an ad or authorise spending.</span>
  </p>
</section>`

const runLink = '<a class="button" href="/run">Run Trivet</a>'

export function homeHtml(run: RunData): string {
  const repository = escape(run.repository)
  const links = `<a href="${repository}/blob/v0.1.2/docs/agents.md">Docs</a><a href="${repository}">GitHub</a>`
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Trivet · Ad planning and budget review</title>
  <meta name="description" content="Compare a month of Google Ads spend with qualified leads and payments. Review private budget proposals and their earlier versions.">
  ${iconHead}
  <link rel="stylesheet" href="/fonts/fonts.css">
  <style>${homeStyles}</style>
</head>
<body>
<header id="site-header">
  <div class="rail">
    <a class="brand" href="/"><img alt="" src="${escape(identity.mark)}" width="42" height="42"><span>Trivet</span></a>
    <nav aria-label="Main navigation">${links}${runLink}</nav>
  </div>
</header>
<main>
  <section id="overview" class="hero">
    <div class="rail">
      <h1>Plan your next <span>ad budget.</span></h1>
      <p>Compare Google Ads spend with qualified leads and payments.
        <span class="wide">Review your agent’s proposal for next month.</span>
        <span class="phone">Review next month’s proposal from your agent.</span>
      </p>
    </div>
    ${campaign}
  </section>
  <div class="reading rail">
    ${proposal}
    <section id="payments">
      <h2>
        <span class="wide">Follow the money back to a campaign</span>
        <span class="phone">Trace a payment</span>
      </h2>
      <p>
        <span class="wide">Choose a completed month. Enter the account total and bring two CSV files, one for Google Ads campaigns and one for sales and payments. Trivet checks whether campaign costs add up to the account total.</span>
        <span class="phone">For a completed month, enter the account total and bring two CSVs. Trivet checks Google Ads costs against the total and matches campaigns to sales and payments.</span>
      </p>
      <p>
        <span class="wide">Open a campaign to trace a click to a payment. A receipt shared by two contacts counts once. Refunds reduce the total. You can see which payments still lack a match.</span>
        <span class="phone">Follow a click to a receipt. Shared receipts count once. Refunds reduce the total. Unmatched payments stay separate.</span>
      </p>
    </section>
    <section id="versions">
      <h2>
        <span class="wide">Keep the original when the numbers change</span>
        <span class="phone">Keep both versions</span>
      </h2>
      <p>
        <span class="wide">A late refund can change the picture. Revise the sources, save a new comparison and reopen either version. Export the comparison as a CSV.</span>
        <span class="phone">Late refund? Revise the sources, save a new comparison and reopen either version. Export a CSV.</span>
      </p>
    </section>
    <section id="pacing">
      <h2>Check spending so far</h2>
      <p>
        <span class="wide">Give your agent a plan and dated spending figures. It can compare recorded spend with the plan to date and estimate the month-end total. A reported zero counts as zero. Missing figures stay unknown.</span>
        <span class="phone">With dated figures, your agent can check spending against your plan and estimate the month-end total. Missing figures stay unknown, even when the plan calls for no new spend.</span>
      </p>
    </section>
    <section id="review">
      <h2>What’s worth another test?</h2>
      <p>
        <span class="wide">In the April example, Trivet suggests reviewing Payroll integrations for a future test. You can see why, when to look again and which sales still need checking. Your campaigns stay as they are.</span>
        <span class="phone">See why Trivet suggests another look at Payroll integrations. Saving the comparison leaves your campaigns untouched.</span>
      </p>
      <div class="cta">${runLink}</div>
    </section>
  </div>
</main>
<footer id="site-footer"><nav aria-label="Footer navigation">${links}</nav></footer>
</body>
</html>`
}
