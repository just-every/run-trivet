# Trivet · Paid advertising

**Which campaign earned another dollar?** Compare a closed month of Google Ads or Meta Ads spend to qualified leads and net receipts. See what you can trace, what you cannot attribute and what evidence could change your decision. An agent can buy, change and stop campaigns within a hard cap, and read their spend by source and campaign, once the owner connects an ad broker that speaks [Trivet's interface](docs/campaigns.md#the-network-interface). None comes with Trivet, and it cannot buy at Google, Meta or Microsoft directly. You can [stop an ad that was bought through Trivet yourself](docs/stop-an-ad.md), without an agent.

```sh
curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-trivet
```

This line starts a private Trivet on your own computer. It needs Git and brings its own Node.js and pnpm. To start it again, run it from the same folder.

## Start from a checkout you already have

Use Node 22.20.0 and pnpm 10.12.4.

```sh
pnpm install --frozen-lockfile
pnpm exec rer dev
```

Either way, open the private sign-in link printed by the command on this computer. Keep it out of logs and shared messages. Stop the local installation from its folder with `pnpm exec rer dev --stop`, or with `~/.local/bin/rer dev --stop` if you used the one line and have no pnpm. To back up, restore, update or mend an installation, follow the numbered steps in [Operations](OPERATIONS.md).

## Let your agent do it

The agent on your own computer, such as Claude Code or Codex, can work here without a Business account. Sign in as the owner, open `/agents/keys`, choose **Look only** or **Look and work**, and copy the one line shown into your agent. This also works with the copy that `pnpm exec rer dev` runs on your computer, while it runs and for an agent on the same computer. Under **Look and work** a new campaign and a higher cap wait for your yes until you change the policy. Starting a paused ad again within the cap you approved does not.

[Connect your agent](docs/connect-agent.md) has the details and the other ways. It can then [run one small campaign](docs/first-campaign.md): one yes from you for the money, a hard limit, and a plain answer to what it cost and brought.

## Stop waste on Google Ads

[Check your Google Ads connection](docs/google-connection.md) and follow one campaign from dated evidence through monthly reconciliation and independent status checks. No developer token is needed.

[Find campaigns by client and date](docs/google-inventory.md) with read-only access. Compare dated cost and delivery before selecting an exact pair.

[Inspect and pause one enabled campaign](docs/google-pause.md) by its exact client and campaign IDs without a broker. This requires separate access. Check the status again and verify actual delivery and cost independently.

## Before the first campaign

Ask your [paired agent](docs/agents.md#save-a-first-budget) to propose a monthly budget and save its reasons. A proposal can recommend zero new spend even when past activity is unknown. Sign in at `/app` and open **Budget drafts** to review the amount, author and earlier revisions. Saving a proposal never starts an ad or authorises a payment.

## Which advert to keep

[One call](docs/results.md) gives an agent a line for each advert or letter: money spent, visits, requests, paid orders, money back and what one buyer cost. Any payment tool can post the orders, so nobody types them. Without one that posts, the line shows spend, visits and requests, and orders as unknown.

## Move from another tool, an agency or a spreadsheet

[Move in](docs/move-in.md) names the files to ask for from Google Ads or Meta Ads Manager, how your agent brings up to two years in, what stays where it is, when the old tool can go and how to take everything out again.

## Reconcile a month

An authorised agent can use the [agent tools](docs/agents.md) for this entire job. Owners and administrators can also open **New comparison** at `/app`.

1. Retrieve Google Ads campaign statistics and the account total for one closed calendar month. Include paused and removed campaigns. Use the provider's currency, time zone and numeric customer ID. Keep the extraction date.
2. Retrieve the corresponding first-party contact, deal and payment evidence. Remove names, email addresses, addresses and unrelated columns before import. Leave missing evidence blank. Keep source identifiers intact.
3. Enter the interaction month, total spend, evidence cutoff and attribution window. Name the qualification rule with its version. Supply the two [CSV exports](docs/exports.md). Choose **Reconcile and save**.
4. Check the difference from provider spend. Open unresolved rows and each campaign to follow a click to a receipt. Compare provider conversions with the qualified count, cost per qualified lead and net return. Provider conversions are [what the platform credits to its ads](docs/close.md#what-the-ad-platform-counts-for-itself), not what the ads caused. Export the comparison or revise it when sales records change.

The comparison has no ad-network credentials and sends no signals. A missing match leaves the sale unresolved. Attribution does not establish incremental lift. Use **Revise sources** to save an amended comparison alongside the old one.

[Product contract](CONTRACT.md) · [Acceptance](ACCEPTANCE.md) · [MIT licence](LICENSE) · A Run Edit Run project

## Check the next operation

[Hand over text and page versions offline](docs/creative.md#hand-over-text-and-page-versions-offline) from a checkout. Match each offer to its dated capture, see what changed at the same address and find the checks the next editor needs to repeat.

The [agent guide](docs/agents.md) explains how to prepare budget, creative, recovery, conversion and handover work and compare later observations. [Campaigns](docs/campaigns.md) explains how an agent buys and reads back paid campaigns at the network the owner connects, under company policy and each campaign's hard cap.
