# Buy and run paid campaigns

An agent with `campaigns:write` creates, changes, pauses, resumes and stops paid campaigns at the ad network the owner connected, through `/mcp`. With `campaigns:read` it reads each campaign back from the network and reads spend and results by source and campaign over a UTC window. Two things restrain it: the company policy, under which the owner approves new money, and each campaign's hard cap.

## Connect a network

The owner sets these as deployment secrets (`--env-file`, never Git):

- `TRIVET_AD_NETWORK`: `google`, `meta`, `microsoft` or `http`.
- `TRIVET_AD_NETWORK_URL` and `TRIVET_AD_NETWORK_TOKEN`, for `http` only. These are the https address of a network or broker that speaks [the network interface](#the-network-interface) and the bearer token it issued for one ad account.

This version has no direct Google, Meta or Microsoft transport. Those three answer `network_not_connected` and list the account, token, consent and IDs the owner needs, so an agent asks for exactly that. Until a direct adapter lands, reach those networks through an HTTP broker. A modelled network, such as a lab's, speaks the same interface.

## Buy

Call `trivet.campaign.apply` with a fresh `idempotency_key`:

~~~json
{"op":"create","launch":false,"campaign":{
  "key":"spring-search","name":"Spring service visits","currency":"USD",
  "dailyBudgetMicros":20000000,"capMicros":300000000,"startDate":"2027-03-01","endDate":"2027-03-31",
  "audience":{"locations":["US"],"ageMin":25,"keywords":["boiler service"]},
  "creative":{"headline":"Boiler service this week","body":"Book a visit in two minutes.","destination":"https://example.com/book"}}}
~~~

- Money is in integer millionths of `currency`. `capMicros` is the campaign's **hard lifetime cap**. Trivet sends it to the network as the lifetime budget, and the network stops delivery once the campaign has spent it. `dailyBudgetMicros` cannot exceed it.
- `key` becomes `utm_campaign`. Trivet sets `utm_source` (the network's source name), `utm_medium=paid` and `utm_campaign` on the destination. A visit from the ad carries the same keys the spend rows use.
- `launch: true` starts delivery as soon as the call runs. Otherwise the campaign is created paused.
- The call is classed `money`, measured as the cap in minor units, with the network as a known counterparty. It is also classed `external` because the ad is public. If company policy holds money, the answer is `approval_required` with the approval link, and nothing reaches the network. Once the owner approves, send the same call with the same key to collect the result.
- The answer has `state`. `applied` comes with the campaign as the network now holds it. `unknown` means the network gave no usable answer: read the campaign before changing anything. The network's own refusal comes back as `network_refused`, with its words, its `network_code` and the `field` when it names one.

## Change, pause, resume and stop

- `{"op":"change","id","revision","set":{...}}` changes `name`, `dailyBudgetMicros`, `capMicros`, `endDate`, `audience` or `creative`. Send the campaign's current `revision`; a stale one gets `revision_conflict`. A higher cap is new money and goes to the owner under policy. A new audience, creative or name is classed `external`. A lower budget is `standard`. A cap below what the campaign has already spent is refused with `cap_below_spend`.
- `pause` and `stop` are `standard` and never wait for anyone. `stop` is final.
- `resume` is classed `live`. It is refused with `cap_reached` once the campaign has spent its cap: raise the cap first.

## Read back

`trivet.campaign.read`:

- With no arguments it lists Trivet's campaigns, says whether a network is connected and, if not, what it needs.
- With `{id}` it reads the campaign from the network. It returns the network's status (`active`, `paused`, `stopped`, `in_review` or `rejected`), its review note, its version and the spend to date. It also shows `capReached`, any `drift` from what Trivet last set, and `resolved`, the write a lost answer had left pending. If a create never reached the network, the answer is `not_created`.
- With `{from, to}` (UTC dates, `to` exclusive, and an optional `id`) it returns the window. Each row in `rows` gives `source`, `campaign`, `currency`, `spendMicros`, `spend`, `impressions`, `clicks`, `conversions` and the Trivet campaign ids. It also returns `daily`, per-currency `totals`, `as_of` and `coverage` (`counted`, `final_through`). Use `spend` for display. The Cost column in `historyCsv` preserves integer millionths as decimal currency units, including fractions of a cent.
  - `complete`: every day in the window is final. A 0 is a real zero.
  - `partial` with `reasons`: `window_open` (the window reaches past `as_of`), `provisional` (days the network has not finalised) or `campaign_unconfirmed`.
  - `no_source`: `network_not_connected` (with `needs`), `no_campaigns` or `no_campaign_in_window`.
  - `read_failed`: there is no usable figure. Retry an unavailable read. For `spend_out_of_range`, narrow the selection so totals fit in safe integer micros.

## Move a fixed budget between campaigns

1. Read both IDs and check their currency, revisions and lifetime spend. `capMicros` is Trivet's committed limit for a confirmed campaign. `network_state.spentMicros` is spend through `network_state.as_of`. `headroomMicros` is the unspent part of that cap, floored at zero. It is null while a write is pending or the observed version, currency or cap cannot confirm the limit.
2. Request the reduction first. If the answer is `unknown`, `pendingChange.set` holds the requested fields and `pendingChange.expectedVersion` is the network version used for the write. Read the ID until a different version matches every requested field. Check the new cap and revision. A stale or mismatched answer leaves the request open and blocks another change. An exact retry returns the original receipt, which can still say `unknown`.
3. Only the confirmed reduction frees money for the second campaign. Request its increase separately under the existing money policy. Read both IDs again and check their caps against the fixed total. The two writes are independent. Trivet does not transfer money automatically or enforce a combined cap.

## Reconcile a network month

1. List the campaigns and retain each Trivet ID, `networkId`, source and campaign key. Read each ID to check the lifetime cap and spend to date. Use a separate window read for actual period spend. Only campaigns Trivet created are counted.
2. For one closed UTC month, read from its first day to the next month's first day. Check for `complete` and verify that the campaigns share the same account and currency. Pass `historyCsv` unchanged to [the comparison tools](agents.md#compare-a-closed-month) with `timeZone` set to `UTC` and an independent control for the same selection. Compare imported micros to the window total. Investigate any variance.
3. Source and campaign tags group visits. To credit a sale, use first-party evidence linking the click to the numeric account and native `networkId` in Campaign ID. Keep missing mappings blank and inspect `report.evidence.findings` and `unresolved`. Use opaque IDs and omit personal details. No sales evidence goes to the network.
4. Trace a paid start to a distinct deal with a positive receipt. A won stage alone does not establish payment. Repeat the same receipt ID across contacts on that payment. For a later refund, keep the original interaction, add a negative receipt with its own ID and date, and record a new decision with a later cutoff and fresh key. Reopen both decisions by ID and compare matched net and return alongside unresolved amounts.

## The network interface

An HTTP network or broker answers JSON under its base URL. Every request carries `authorization: Bearer <TRIVET_AD_NETWORK_TOKEN>`.

| Call | Body or query | Answer |
| --- | --- | --- |
| `POST /campaigns` | `{requestId, status, spec}` | `{campaign}` |
| `GET /campaigns?requestId=` | | `{campaigns:[campaign]}`, empty if no create used it |
| `GET /campaigns/{id}` | | `{campaign}`, 404 if none |
| `PATCH /campaigns/{id}` | `{requestId, expectedVersion, set}` | `{campaign}`, 409 if the version moved |
| `POST /campaigns/{id}/status` | `{requestId, status}` | `{campaign}` |
| `GET /spend` | `campaigns` (comma-separated ids), `from`, `to` | `{asOf, finalThrough, days:[{campaign, day, spendMicros, impressions, clicks, conversions}]}` |

- `spec` is `{name, currency, dailyBudgetMicros, capMicros, startDate, endDate, audience, creative}`, as in the create call. The destination is already tagged.
- `campaign` is the spec plus `id`, `status` (`active`, `paused`, `stopped`, `in_review` or `rejected`), `review` (a note or null), `version` and `spentMicros`.
- The network must:
  - answer a repeated `requestId` with the result it already made, never a second campaign or change;
  - stop delivery once `spentMicros` reaches `capMicros`;
  - report spend by UTC day, with days before `finalThrough` final and a missing day being zero.
- A 4xx answer is a refusal, `{error:{code, message, field?}}`, and nothing changed. A 5xx answer, a timeout or a malformed body leaves the outcome unknown until it is read back.
