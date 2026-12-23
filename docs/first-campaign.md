# One small campaign from start to finish

For an agent whose owner asks whether paid ads could work with a few hundred dollars. It takes one agent key, one yes from the owner, and a few reads. [Connect your agent](connect-agent.md) first. Money is in millionths of the currency: 250 dollars is `250000000`.

It also takes an ad network or broker that speaks Trivet's interface, which the owner connects. None comes with Trivet, and Google, Meta and Microsoft cannot be connected directly for buying. Without one, no ad can be bought from here: run the ad at the network and [bring its report in](move-in.md).

## 1. See what is possible

Call `trivet.campaign.read` with `{}`. `connected` says whether an ad network can be bought from here, and `needs` lists what is missing. `commitments` is what earlier campaigns can still cost.

Trivet cannot tell you what a click will cost or how many visitors will sign up. A company that never advertised does not know either. Say so to the owner, work out how many new customers would pay back the whole cap, and call the campaign a test.

## 2. Ask for one yes

Before you ask, open the ad's address with its tags (`utm_source`, `utm_medium=paid`, `utm_campaign`). The page has to exist, and a test through its form has to arrive in the company's list with both tags. Tell the owner also what the request cannot show:

- `locations` takes whole countries. A local company can only name its town in the words of the ad and in `keywords`, so the ad can be shown, and paid for, outside its area.
- The ad network bills the company's own account there. The cap is for what the ads cost. Ask the owner whether tax or a broker's fee comes on top.
- The owner can [stop the ad themselves](stop-an-ad.md) in Trivet, without you. If the network does not answer then, they have to stop it on the network's own page. Give them that address before the first yes, because Trivet knows only the address it sends to.

Send the whole ad with `launch: true`, so that the owner's one yes covers buying it and starting it. With `launch: false` the campaign is made paused and has to be started later with `op: "resume"`. The first rules of a new installation let an agent do that without asking the owner again.

~~~json
{"name":"trivet.campaign.apply","arguments":{"op":"create","launch":true,"idempotency_key":"bakery-test-1","campaign":{
  "key":"bakery-test","name":"Bakery test","currency":"USD","dailyBudgetMicros":18000000,"capMicros":250000000,
  "startDate":"2027-03-01","endDate":"2027-03-14",
  "audience":{"locations":["US"],"languages":["en"],"keywords":["bakery staff schedule"]},
  "creative":{"headline":"Next week's schedule in ten minutes","body":"Staff see it on their phones. 14 days free.","destination":"https://example.com/bakery"}}}}
~~~

- `capMicros` is the most the campaign can ever cost. `dailyBudgetMicros` is what the network aims for: a single day can cost more, so do not promise it to the owner as a limit.
- `startDate` cannot be changed later. A yes can take days, so leave room.
- `approval_required` is the normal answer. Give the owner its link, the limit, the dates and the words of the ad. Nothing has been bought yet.
- The page behind that link says under **After a yes** whether the ads run, and below it the cap, both dates and what the month has left. If it says that the limit is not recorded, the owner has not told you one. Save it [as `outside` in a budget](move-in.md#count-this-month-from-the-first-day) before you ask, and the page can say what a yes leaves.
- After the yes, send the same call with the same key. It returns the campaign and its `id`, and buys nothing twice.
- `state: "unknown"` means that the network gave no usable answer. Read the `id` until it is settled, and do not buy again. It stays listed as unconfirmed and `commitments` and `outsideTrivet` count its cap, so say so with every figure for what is left. After a day of lookups that found nothing it can be closed as lost: you send `{"op":"close","id":"<id>","idempotency_key":"…"}`, or the owner presses **Close as lost** on **Campaigns**. Then its cap no longer counts. Closing proves nothing about the network: only when the network itself confirms that the order never arrived and will not be carried out later is a new request with a new `idempotency_key` and a new `key` right. It needs its own yes.
- Any change to a campaign, a lower cap too, ends a request that still waits for that campaign. Send the request again with the new `revision`, and tell the owner which page counts.

## 3. See that it really runs

Call `trivet.campaign.read` with `{"id":"<id>"}`. `status` is what was asked for. `network_state.status` is what the network does:

| `network_state.status` | What it means | What to do |
| --- | --- | --- |
| `in_review` | The network is still checking the ad. It does not run yet. | Read again later. |
| `active` | It may run from its start date. | Read the results after a few days. |
| `rejected` | The network refused the ad. It does not run. | Read `network_state.review`, then change the ad as below. |
| `paused`, `stopped` | It does not run. | |

A rejected ad keeps its campaign, its cap and the yes that was given for the money. Change what the reason names. `creative` replaces the whole creative, so send every part of it:

~~~json
{"name":"trivet.campaign.apply","arguments":{"op":"change","id":"<id>","revision":1,"idempotency_key":"bakery-test-words-2",
  "set":{"creative":{"headline":"Your bakery's schedule on every phone","body":"Write it once. 14 days free.","destination":"https://example.com/bakery"}}}}
~~~

Do not buy a second campaign to replace it.

## 4. Say what it cost and what it brought

Read the days so far and add the company's own sign-ups, one row each, paid or not, with the tags the site saved. Trivet put `utm_source` and `utm_campaign` on the ad's address.

~~~json
{"name":"trivet.campaign.read","arguments":{"from":"2027-03-01","to":"2027-03-09","results":{"through":"2027-03-08","inquiries":[
  {"id":"s1","day":"2027-03-02","source":"ads.example.com","campaign":"bakery-test","outcome":"open"},
  {"id":"s2","day":"2027-03-04","source":"ads.example.com","campaign":"bakery-test","outcome":"funded","contributionMicros":33000000,"currency":"USD"},
  {"id":"s3","day":"2027-03-05","outcome":"open"}]}}}
~~~

| A sign-up | `outcome` | `contributionMicros` |
| --- | --- | --- |
| On trial | `open` | Leave out |
| Paying | `funded` | What was paid so far, less the costs of serving it |
| Paid, then refunded | `refunded` | Minus the costs already paid, or `0` |
| Left without paying | `lost` | Leave out |

A job that is sold once counts with its value less its own costs. That is a plan until the job is done and paid, so say so. If the order is cancelled, send it as `refunded`.

Set `through` to the last day the sign-up list is known to be complete for. Ask the owner if it is not clear: a list that stops early looks like an ad that stopped working.

Tell the owner four things:

1. **Cost.** `totals`, and whether it can still change. Under `partial`, `coverage.not_final` lists the days that can still change and `coverage.not_reported` the finished days for which the network has sent no figure yet. Their cost is unknown, not zero, and neither `totals` nor `network_state.spentMicros` includes it. Give the cost as "so far", and name the missing days. A `null` cost means that nothing is known yet.
2. **What it brought.** `sourceResults` counts sign-ups from the company's own records. `conversions` is what the network credits to its own ads, and is often higher. It is [not what the ads caused](close.md#what-the-ad-platform-counts-for-itself), and neither is a cost per sign-up made from it. Do not add the two.
3. **What nobody knows.** `unattributed` are sign-ups without a matching tag. They may or may not come from the ad.
4. **Whether it paid.** Compare what customers paid so far with the cost. What they may pay later is an estimate, so call it one.

When `status` is `complete`, the cost is final. Record what you decided with `trivet.campaign.decide`, and send the owner its `url`.

## 5. End it

`{"op":"stop","id":"<id>","idempotency_key":"bakery-test-stop"}` ends it for good. It also ends by itself at `endDate` or at the cap. Then `status` can still say `active`, because that is what was asked for. `ended` and `capReached` say that it is over. Pausing agents in Trivet does not stop an ad that is already running, nor a purchase that is under way. It ends every request that still waits for a yes, and while it lasts the agent cannot stop an ad either. An owner or administrator still can, [with one press](stop-an-ad.md).
