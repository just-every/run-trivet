export function entry(drafts: boolean, owner: boolean) {
  return `<section class="entry">
    <h1>${drafts ? 'Budget drafts' : 'Plan your first campaign'}</h1>
    ${drafts ? '<p>No proposals saved yet.</p>' : ''}
    <div class="steps">
      <div class="step"><span>1</span><div>No ad account needed. Copy this request to your agent.${owner ? ' No agent here yet? <a href="/agents/keys">Let your own agent in</a>.' : ''}</div></div>
      <p class="request" tabindex="0">Suggest a private ad budget for next month. Say how much new spend you recommend, why, what’s missing and when to revisit it. Save the draft here.</p>
      <div class="step"><span>2</span><div>Once your agent saves it, review it in ${drafts ? 'Budget drafts' : '<a href="/app?budgets">Budget drafts</a>'}.</div></div>
    </div>
    <p>A draft doesn’t authorise spending or change ad delivery.</p>
    <footer>Have a closed month? Compare Google Ads or Meta Ads exports with leads and payments.
      <a href="/app?new">New comparison</a></footer>
  </section>`
}
