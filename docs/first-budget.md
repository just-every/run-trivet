# Your first budget

With no closed month, start in **Budget drafts**. No ad account is required. Missing history means past spend is unknown.

## Ask for a proposal

Give your paired agent a month, your available capacity and any limits. Ask it to suggest how much new spend to allow, explain the evidence and gaps, set a revisit date and save a private draft. It can recommend **No new spend**.

The agent previews with `trivet.operations.plan`, saves with `trivet.budget.save` and checks the returned ID with `trivet.budget.read`. It needs the corresponding planning, draft write and draft read permissions.

## Read the draft

Open a month in **Budget drafts**. Check **Proposed new spend**, **Author’s reason**, **Revisit** and **Draft ID**. If an agency or another tool already spent or promised money this month, the agent can add it as `outside`, with the month’s limit. It is shown as told, with what is left of the limit. **Campaigns** also takes off what was bought through Trivet. A draft never measures spend or results. Once campaigns are bought, it links to **Campaigns** for them. Saving a proposal grants no authority to spend and changes no ads.

Ask the agent to revise the current draft by ID when assumptions change. Open the previous revision to compare the amounts and reasons. When a campaign has run for a full month, [close the month](close.md) separately.
