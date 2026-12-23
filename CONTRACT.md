# Trivet target product contract

Paid advertising by Run Edit Run. The published clause describes the workflow available in this edition. The target clauses describe the wider product.

## Product target

Trivet is a paid media operations desk for a small US business that needs to know which advertising produced qualified business and what to change next. It replaces the campaign reporting and management work a buyer does in Google Ads, Optmyzr, Adalysis, Opteo and agency spreadsheets. It can start with a private budget before the first campaign or with historic Google Search spend and company-held sales evidence. It carries the next budget decision through campaign changes, destination checks and provider-confirmed results across Google Search, Microsoft Search and Meta Ads.

| Product question | Target |
| --- | --- |
| Category | Paid advertising operations and qualified-outcome reconciliation |
| Incumbents a buyer switches from | Google Ads management screens and Editor for covered jobs, Optmyzr, Adalysis, agency workbooks |
| Up-and-comers it must also beat | Opteo's agent-assisted operations, TrueClicks monitoring, Atria's creative workflow and an operator using Google's open-source Ads MCP |
| First buyer | A US B2B software or service business with an active or dormant Google Ads account, a CRM or payment export and one marketer responsible for a USD budget |

The primary journey: The company's agent retrieves past spend and sales records, reconciles matches and gaps, decides what deserves another dollar under company policy, makes the permitted change and checks what the provider actually did. The buyer can open the decision and its evidence at any point.

**First-week outcome.** For one historical period, the agent delivers a campaign comparison tied to the provider spend total, shows how much qualified business can be linked to each campaign and records a decision with its reasons. The decision can be to leave every campaign paused.

## How the agent works

The agent researches the destination and terms, obtains evidence, executes permitted work under existing policy and Pause, checks the result independently and follows up. It solves missing tooling through permitted routes. It skips banned promotion. If original human writing is required it supplies sources alone. Only an actual restriction can reserve an otherwise permitted act to a person. Prepare all allowed material, explain that one act and the restriction, continue independent work, resume from observed state and verify. Never enter a person's password or second factor.

Shared duties in [BASELINE.md](BASELINE.md) apply. The clauses below describe what Trivet adds.

## First budget

Before an account, history or a closed month exists, a paired agent can preview proposed new spend with `trivet.operations.plan` under `planning:read`, save privately with `trivet.budget.save` under `budgets:write` and verify the returned ID with `trivet.budget.read` under `budgets:read`. An owner or administrator can find the same revisions under **Budget drafts**. A proposal can be zero. It records no measured outcome, permission, commitment or provider action.

Only `trivet.decision.record` and `trivet.history.import` with `decisions:write` ingest monthly sources. The import takes many closed months at once, marks each as imported with its source and can be undone. Only `trivet.transfer.ingest` with `transfer:import` accepts handover import and restore. The [scope guide](docs/agents.md#scope-boundaries) and [tool declaration](agent-surface.json) describe the installed tools. The target table below includes future capabilities.

## Published clauses

- `ADS-CLOSE-001`: *Tier:* Core

### Core · Historical comparison

#### ADS-CLOSE-001 — Reconcile a closed month from exports

**Requirement.** An owner or administrator can compare one closed month of Google Ads spend with supplied first-party sales and payment records, trace matched business and unresolved evidence, and save a recommendation without new spend.

**Acceptance.**

1. Supply a monthly campaign export and an independent account spend total with dated, scoped sales evidence. Open the campaign comparison and trace the control difference, qualified leads, and matched and unresolved net receipts to their source rows.
2. Save the recommendation, revise the sales evidence, then reopen both decisions with their separate figures. Export the comparison. The workflow needs no ad-network credentials and performs no provider writes.
3. On the public homepage, compare one campaign’s reported conversions, matched qualified leads and wins on desktop and phone. Distinguish this closed month from a separate private proposal with unmeasured spend and results. Both Run actions open the same chooser with local instructions.

## Target clauses

### Core

#### ADS-HISTORY-001 — Recover account and campaign history

*Tier:* Core

**Requirement.** Import Google Ads reporting and Editor CSVs or use the reporting API. Keep account, campaign and available ad group IDs, including removed or renamed entities, source time zone, currency, granularity and extraction date. Preserve daily cost, clicks, impressions and reported conversion actions at their actual reporting grain. Extend BASE-DATA-001 with provider control totals.

**Acceptance.**

1. Import daily figures and an overlapping monthly export for the same account. The campaign totals reconcile to the comparable provider period without counting the overlap or summing cost twice across conversion actions. Differences show the amount and affected dates.
2. For history only available monthly, the operator can see the source month, missing dates and dimensions. Reimporting an amended export shows which source values changed. A provider timeout resumes at the last completed page without dropping or duplicating a row.
3. On an account with all campaigns paused or removed, the report is usable from a file with no live credentials. An import produces no provider mutation or scheduled launch.

#### ADS-EVIDENCE-001 — Match qualified leads and net receipts

*Tier:* Core

**Requirement.** Map CRM and billing records from HubSpot exports, other documented CSVs or connected company tools. Keep the company's versioned qualification definition, opportunity IDs, receipts, refunds, click/campaign evidence, event dates and native currency. Raw customer records stay within the authorised business boundary. Extend BASE-DATA-003 with removal of individual match evidence and recomputation of derived totals.

**Acceptance.**

1. Link two qualified contacts on one won deal to one payment. For a $100 receipt and $20 refund, the campaign shows two distinct qualified contacts, one won deal and $80 collected net. A repeated receipt and a second account's identically named campaign add nothing.
2. A missing click mapping, conflicting candidate campaigns, a missing historical stage date and a withheld identifier each get a reason and source. A matching UTM label alone cannot create an individual sale-to-click match. Counts and total known cash reconcile across matched and unresolved records.
3. Compare older and newer sales cohorts under an explicit date basis, attribution window and as-of date. A late payment or refund revises the relevant cohort with the change visible. A mixed-currency report keeps native amounts separate unless it records an exchange rate, source and date.

#### ADS-DECISION-001 — Decide which spend merits another test

*Tier:* Core

**Requirement.** Compare campaigns by spend, Google-reported conversions, qualified leads, booked value and matched net receipts. Show the basis for cost per qualified lead and matched return on spend, coverage by count and value, and which data or uncertainty might reverse a recommendation.

**Acceptance.**

1. With $500 of spend, five distinct matched qualified leads and $800 matched net receipts in the selected cohort, the report shows $100 per qualified lead and 1.6× matched return, with links to the source totals and definition. Zero denominators display an unavailable ratio.
2. A campaign with cheap form fills and no verified downstream outcomes displays the evidence gap. Under company policy the agent records a decision to retain, pause, run a bounded experiment or collect better data, with its reasoning, responsible actor and revisit date. It follows through when authorised.
3. Reopen a saved decision after the CRM changes. The original as-of report and the revised figures are distinguishable. Exporting the comparison includes unresolved amounts, source dates and the effect of incomplete cohorts.

#### ADS-BUDGET-001 — Pace money across accounts and channels

*Tier:* Core

**Requirement.** Set a company's period budget and allocations by account and campaign. Show spend to date, planned and projected spend, measurement lag, shared provider budgets, currency and provider spending rules.

**Acceptance.**

1. Allocate $600 to Google Search and $400 to Microsoft Search from one $1,000 monthly envelope. Reallocating $100 from Google to Microsoft produces $500 and $500 and identifies affected shared budgets. A linked Meta boost appears once under its provider account and promotion ID. When Stump manages that boost, Trivet counts its commitment and spend once. The agent follows the suggested change through Stump and reconciles the receipt. Trivet makes zero provider writes to the boost.
2. Given a $50 Google average daily budget, show that most eligible campaigns may be billed up to $100 in a day, flag exceptions by campaign type, and distinguish daily settings from the company envelope. Mark stale sources with their last refresh.
3. When two editors allocate the same remaining money, the second sees the changed balance before committing. A forecast identifies its assumptions and the campaigns driving a projected overrun.
4. With no observations, propose zero new spend, save once under replay and read the same ID after restart. Revise it and reject a stale edit. The owner can reopen both revisions. The comparison count stays unchanged and measured spend stays unknown.

#### ADS-CREATIVE-001 — Bind the ad to the page it promises

*Tier:* Core

**Requirement.** Keep each paid creative version, platform or asset-library ID, offer, claims evidence, rights and expiry evidence, intended audience, final URL, tracking values and destination-page revision or dated capture together. The page and assets may come from any publishing or creative tool.

**Acceptance.**

1. Open a campaign and inspect the ad as served, the corresponding page version or last observed capture, and which variation and goal it served. A new asset or page revision preserves the earlier pair.
2. A destination that redirects to the wrong offer, drops a required campaign parameter or returns a 404 produces a specific finding tied to the affected ads. An expired licence or a page missing the advertised offer appears beside the affected version.
3. The agent applies a permitted correction through the page or creative tool using the required dimensions, text, destination and evidence. It rechecks the actual destination and keeps the previous and replacement evidence. A correction outside its authority remains a specific open dependency while independent work continues.
4. A clip licensed for website and ad use loses its paid scope. Recheck the issuing library's current grant and asset revision before launching an ad. An older saved copy cannot authorise a new use. Identify affected live placements, stop the managed uses through their controlling tool and request action from any external custodian with sole control. Reconcile observed stops and keep unconfirmed removals open.

#### ADS-CHANGE-001 — Execute a paid campaign change

*Tier:* Core

**Requirement.** Create, edit, launch, pause and resume Google and Microsoft Search campaigns and Meta paid campaigns within each network's supported capabilities. A change names its account, audience or targeting, creative, schedule, bid or budget effect, current values, expected outcome and observation date. Extend BASE-AGENT-012 with provider comparison and readback.

**Acceptance.**

1. On Google Search, create a campaign and ad group with keywords, negatives, a responsive ad and final URL. A proposed budget edit or new negative previews affected campaigns and records the resulting resource ID and value at Google.
2. On Microsoft Search and Meta, perform a supported change using the network's native campaign/ad group or campaign/ad set/ad identifiers. An unsupported field is identified before submission. The provider's effective delivery and review state remain visible separately from its configured state.
3. If an agency edits the target after preview, the agent reads the changed value, recomputes the change under the same policy and checks current authority before applying a new revision. A partial batch reports each result. A timeout triggers readback against the original request and provider IDs. The agent resumes confirmed unapplied work and leaves any unconfirmed outcome open without creating a second campaign or budget change.

#### ADS-RECOVER-001 — Contain and recover from campaign changes

*Tier:* Core

**Requirement.** Trace a budget spike, broken destination or provider rejection to relevant changes and the last observed settings. Support pause and a compensating change wherever the provider supports them. Extend BASE-AUDIT-001 with external action IDs and evidence of the effective state.

**Acceptance.**

1. A spike after a shared budget edit identifies all affected campaigns, the actor where known, the last observed values, pending spend and a corrective action. Restoring a supported value reads the actual value back and keeps the original change.
2. A campaign paused at the provider records when that status was observed. Late spend, already served impressions, purchases and expired auction opportunities remain part of the record.
3. An ad disapproval retains the provider's reason, affected creative, corrective evidence, appeal reference and latest provider decision. When provider review is pending, a ticket submission does not turn the ad green.

#### ADS-TRANSFER-001 — Take over or hand back campaign operations

*Tier:* Core

**Requirement.** Inventory customer accounts, account holders, billing responsibility, manager links, active rules, conversion actions, creatives, pages, permissions and open commitments. Import Optmyzr report spreadsheets, Opteo changelog exports and available agency/Adalysis report files as evidence. Extend BASE-BACKUP-001 with a restorable, credential-free handover.

**Acceptance.**

1. A successor can open one campaign, its native ID and billing owner, the last verified change and the next action. Imported rules are identified as executable, described-only or missing. An agency PDF retains its source and date. An unverified historical action remains attributed to its source.
2. After restore into an empty installation, totals, campaign-to-asset links, changes, external cases and open work match. Tokens and active provider instructions are absent from the package. Restoring it never starts a live campaign.
3. The agent retrieves records and carries out the transfer with existing access, using a permitted reporting API, export or provider interface. If only the incumbent controls an asset or can grant a right, the agent requests that precise contribution from the administrator, with the provider link and scope. It records who acted, reads the effective permission and resumes the dependent work. Other work continues while the request is open.

#### ADS-SIGNAL-001 — Return eligible sales outcomes to Google

*Tier:* Core

**Requirement.** Use Google's supported Data Manager path to send eligible first-party conversion events to the selected account and conversion action. Publication is a separate operation from local reconciliation. Preserve purpose, consent evidence, time, value, order/event identity, submission and processing diagnostics. Extend BASE-DATA-004 with a destination-specific disclosure record.

**Acceptance.**

1. A locally reconciled lead remains local until selected for transmission under the company's policy and the destination's applicable rules. An event missing required consent, identifiers or destination eligibility has a specific exclusion reason.
2. A batch with one invalid event preserves each diagnostic and successful event identity. Repeating the same submission under its event identity produces no additional counted local event. A correction identifies the original and reports whether the provider can apply it.
3. A successful transport response shows receipt and separately records the strongest processing or attribution evidence actually available. A local per-sale Google attribution is never inferred from an aggregate diagnostic.

#### ADS-MOBILE-001 — Respond to a campaign incident from a phone

*Tier:* Core

**Requirement.** Native iOS and Android apps show budget and provider alerts and make the same campaign inspection, change and recovery operations available for urgent cases. Extend BASE-ACCESSIBILITY-001 with accessible native actions on critical alerts.

**Acceptance.**

1. On each platform, an alert opens the correct account, campaign, remaining budget, evidence time and affected destination. Opening an old alert refreshes the current state.
2. From either app, a person can submit a pause or budget change and see the same provider readback and audit reference on desktop. Losing connectivity leaves the outcome explicit and never replays a stale spend change silently.

### Agent surface

#### ADS-AGENT-001 — Operate the same campaigns through MCP

*Tier:* Agent surface

**Requirement.** The agent operates the full workflow for a named person within that person's role and standing authority, using the same records and controls as the buyer interface. BASE-AGENT-002, BASE-AGENT-006, BASE-AGENT-007, BASE-AGENT-010 and BASE-AGENT-011 apply. The company's own policy decides the disposition from the action, resources, amount, role and risk. People set policy and Pause. The agent cannot widen its authority. Attribution names who acted and for whom. The agent uses an authorised API, export or other permitted provider interface. When policy, terms or a genuine access restriction reserves a step to a person, request only that step, with the precise scope and why it is required. The named person supplies their own provider authentication or identity proof. The agent never solves a CAPTCHA.

| MCP tools | Job | Core clauses | Possible risk classes |
| --- | --- | --- | --- |
| history.import, history.sync | Preview, import and compare provider history | ADS-HISTORY-001 | standard, external, access, sensitive |
| evidence.reconcile, evidence.erase | Map qualified leads, receipts, duplicates and erasure | ADS-EVIDENCE-001 | standard, sensitive, destructive |
| decision.compare, decision.record | Reproduce performance evidence and record the business decision | ADS-DECISION-001 | standard, sensitive, commitment |
| budget.plan, budget.allocate | Inspect shared budgets, forecast and revise allocations | ADS-BUDGET-001 | standard, money, commitment |
| creative.bind, destination.check, creative.handoff | Pair a version, validate its destination, carry out or route a correction and verify it | ADS-CREATIVE-001 | standard, external, sensitive |
| campaign.preview, campaign.apply, campaign.readback | Make and verify a provider-specific change | ADS-CHANGE-001, ADS-MOBILE-001 | standard, external, money, commitment, live |
| incident.inspect, campaign.recover | Diagnose and contain damage, compensate or collect appeal evidence | ADS-RECOVER-001, ADS-MOBILE-001 | standard, external, money, live, destructive |
| handover.import, handover.export, handover.restore, handover.resume | Transfer evidence, surface a missing right and verify the result | ADS-TRANSFER-001 | standard, sensitive, external, accounts, access |
| signal.validate, signal.submit, signal.diagnostics | Preview disclosures and track eligible conversion submissions | ADS-SIGNAL-001 | sensitive, external, live |

**Acceptance.**

1. An agent can retrieve period, campaign, allocation, creative, evidence and incident resources. A weekly review prompt produces the same as-of campaign comparison and denominators as the web report. Scoped events report data refresh, budget variance, provider change, destination failure, processing diagnostics and completed handoff.
2. Two companies can choose different policies for the same live budget action. The recorded actor, represented person, risk, decision and provider effect match each company's settings. Loss of authority or a person's Pause takes effect before another provider call, and includes the disposition of work already submitted.
3. An authorised agent closes a reporting period, prepares and applies an allowed campaign change, checks its destination and reconciles the provider result. Provider limits, pagination, data windows and company spending limits stay visible. An actual provider-reserved identity step yields the named party, purpose, provider link and waiting condition. The agent prepares the available context, continues other work and resumes from observed provider state without storing private identity documents as campaign evidence.

### Later

#### ADS-EXPAND-001 — Extend buying beyond search and Meta

*Tier:* Later

**Requirement.** Add LinkedIn, retail media and video campaign types using each provider's native billing, targeting, creative and reporting capabilities.

**Acceptance.**

1. Each new connector publishes its supported operations and imports a comparable period to a source control total.
2. A provider-specific edit, failure and recovery are visible independently of other channels in the same portfolio.

#### ADS-TEST-001 — Measure incremental return

*Tier:* Later

**Requirement.** Run supported geographic, audience or time-based holdouts with a predeclared outcome, comparison group, assumptions and observation period.

**Acceptance.**

1. An experiment preserves the frozen design, budget, exclusions, primary outcome and contamination risks through its reporting period.
2. Insufficient information yields an inconclusive result. A completed test separates its estimate and uncertainty from the ordinary attributed revenue report.

## Field proof register

Provider delivery, review decisions and sales impact require observation in the authorised account. A local comparison cannot prove them.

## Boundaries

Ad networks own auctions, placement, platform review, billing and final delivery. The seed can show spend already incurred and a provider's current settings. It cannot promise a cross-network hard stop, approval, reinstatement, incremental lift or future sales. The agent uses permitted provider interfaces for creative and targeting work and follows verification and appeals through to the provider's decision. The named representative performs only an identity or personal authentication step the provider reserves to them. The agent requests any rights or records held solely by the incumbent and verifies the result. Company policy determines any internal review and delegated spend authority.

Trivet manages paid campaigns created or explicitly taken over here. Social posting belongs in Stump core. In the target integration, Stump alone executes boosts it manages on existing organic posts, including their targeting, budgets, changes and provider receipts. Trivet reads those boosts for planning. A campaign built here from an existing post keeps its own paid campaign ID. Before taking over an existing promotion, the agent confirms the previous executor has stopped and reconciles pending writes. Apply the same rule to outside managers.

Vane or another analytics product measures site activity. CRM and billing tools retain source sales facts. Page and creative tools make the assets and publish the destination. For a linked asset the issuing library owns its master revision and grant. Trivet keeps a scoped reference, the evidence checked at use and the provider placement receipt. For a direct upload the company can supply the original evidence here. Raw identities and platform conversions cannot establish causal return.

## Homepage claims

| # | Claim | Clauses |
| --- | --- | --- |
| 1 | Compare a closed month of Google Ads spend with qualified leads, wins and payments. A campaign no sales record matches shows a dash, never zero. | ADS-CLOSE-001 |
| 2 | Have an agent of your own save a private budget proposal before opening an ad account, including no new spend. Saving grants no spending authority. | ADS-BUDGET-001, ADS-AGENT-001 |
| 3 | Check campaign costs against the account total and trace receipts, refunds and unmatched payments. | ADS-CLOSE-001, ADS-EVIDENCE-001 |
| 4 | Record one choice for each campaign with reasons and a date to look again, and export the comparison as a CSV. No ads change. | ADS-CLOSE-001 |
| 5 | Buy or change ads only through a broker that speaks Trivet's interface. Google Ads allows fetching spend and pausing one campaign after set-up. Meta and Microsoft come in as files. | ADS-CHANGE-001, ADS-HISTORY-001 |
| 6 | Work without an agent, or give your own a key that you can stop. A new campaign or a higher cap waits for a person until the policy says otherwise. | ADS-AGENT-001 |
| 7 | Stop an ad that was bought through Trivet yourself, with one press and without an agent. Trivet says stopped only once the broker says so. | ADS-CHANGE-001 |

## Status

Judged from the code and tests at commit `3f761574acef` (2026-12-13). Private proposals need no history. Historical comparisons use supplied exports without ad-network credentials.

| Clauses | Done | Partial | Missing | Total |
| --- | ---: | ---: | ---: | ---: |
| Published | 1 | 0 | 0 | 1 |
| Target and push further | 0 | 11 | 2 | 13 |
| All | 1 | 11 | 2 | 14 |

| Clause | Title | Kind | Status | Evidence | Gap |
| --- | --- | --- | --- | --- | --- |
| `ADS-CLOSE-001` | Reconcile a closed month from exports | published | done | `tests/workspace.mjs`, `tests/comparison.test.mjs` and `tests/home.test.mjs` | |
| `ADS-HISTORY-001` | Recover account and campaign history | target | partial | `tests/history.test.mjs`, `tests/move-in.test.mjs`, `tests/google-spend.test.mjs` and `tests/google-renew.test.mjs` | Google Ads reporting supports offline OAuth renewal. Live account verification, ad group history and durable page recovery remain open. |
| `ADS-EVIDENCE-001` | Match qualified leads and net receipts | target | partial | `tests/evidence.test.mjs`, `tests/move-in.test.mjs` and `tests/results-line.test.mjs` | An agent deletes a person from every saved comparison, and again after an older copy returns. Payment tools post paid orders and refunds, which name no buyer. Connected CRM import remains open. |
| `ADS-DECISION-001` | Decide which spend merits another test | target | partial | `tests/comparison.test.mjs`, `tests/decision.test.mjs` and `tests/results-line.test.mjs` | A person or the agent records a retain, pause, bounded experiment or collect-better-data call per campaign, with reasons and a revisit date. Live follow-through remains open. |
| `ADS-BUDGET-001` | Pace money across accounts and channels | target | partial | `tests/budget.test.mjs` and `tests/budget-door.test.mjs` | Private proposal revisions persist. Shared allocation persistence and Stump receipt retrieval remain open. |
| `ADS-CREATIVE-001` | Bind the ad to the page it promises | target | partial | `tests/creative.test.mjs` | Authenticated reads and corrective writes through controlling tools remain open. |
| `ADS-CHANGE-001` | Execute a paid campaign change | target | partial | `tests/change.test.mjs`, `tests/adbuy-door.test.mjs`, `tests/owner-stop.test.mjs` and `tests/google-pause.test.mjs` | Campaigns are created, changed, paused, resumed and stopped at a network reached through the HTTP interface in docs/campaigns.md, under a hard cap, with readback and reconciliation of lost answers. An owner or administrator stops one without an agent. Direct Google status and pause have synthetic Worker coverage. Live proof, other direct Google changes and direct Microsoft and Meta transports remain open. |
| `ADS-RECOVER-001` | Contain and recover from campaign changes | target | partial | `tests/recovery.test.mjs` | Provider incident retrieval and dispatch remain open. |
| `ADS-TRANSFER-001` | Take over or hand back campaign operations | target | partial | `tests/transfer.test.mjs` | Connected inventory and installation handover persistence remain open. |
| `ADS-SIGNAL-001` | Return eligible sales outcomes to Google | target | partial | `tests/signal.test.mjs` | Authenticated ingestion and processing readback remain open. |
| `ADS-MOBILE-001` | Respond to a campaign incident from a phone | target | partial | `public/trivet.css` | Incident controls and native apps remain open. |
| `ADS-AGENT-001` | Operate the same campaigns through MCP | target | partial | `agent-surface.json`, `docs/agents.md` and `docs/campaigns.md` | Covers comparison, decisions, private proposals, planning, campaign buying and spend readback by source and campaign. Owners read campaigns, decisions and total commitments under **Campaigns** and close a lost purchase or stop an ad there. Changing or pausing a campaign from that page remains open. |
| `ADS-EXPAND-001` | Extend buying beyond search and Meta | target | missing |  | Additional networks remain open. |
| `ADS-TEST-001` | Measure incremental return | target | missing |  | Experiment execution and causal measurement remain open. |
