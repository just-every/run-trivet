# Business reads on a paired Trivet installation

Trivet 0.1.27 updates the Worker. Keep rer 0.2.262 and the existing schema.

## Establish the match

Deliver signed settings at `/api/rer/business-settings` before signed policy at `/api/rer/agent-policy`. Check issuer, canonical application origin, installation ID and Business (`iss`, `aud`, `sub`, `business`) against the intended installation. The first policy also needs that match. An otherwise valid wrong first Business gets 409 and leaves the head empty. The settings delivery deadline does not expire applied settings. Policy and access have their own deadlines.

If retained settings disagree with policy, isolate the installation. Verify identity and the last accepted documents with the owner. A valid bearer alone cannot open the door. Keep the subject mapping, Stop and signed control path available. Only accept authentic forward deliveries for that installation, preserving exclusions. Clearing Pause cannot correct a mismatch. Never edit claims, clear a head, manufacture a sequence, backfill approvals or widen a grant. Stay closed if the original binding cannot be reconciled.

## Worked calls

These are synthetic `tools/call` parameters for `POST /mcp`. Start with fresh `tools/list` as the delegated active owner or admin. The [connection requirements](google-connection.md) and native visibility still apply.

```json
{"name":"trivet.campaign.read","arguments":{"account":"1234567890","month":"2024-02"}}
```

With `campaigns:read`, the [local reporting journey](../tests/google-authority.test.mjs) reads 7200000 micros. Under an approval policy, wait for the authorised person to inspect and decide the exact hold. The request waits for the policy rule's `wait`, up to 30 days, past the bearer that asked. Collect with the same identity, client, arguments and all original scopes, using any live bearer of that agent. A later bearer carries a consent of its own. Substitute the returned handle for the placeholder.

```json
{"name":"trivet.campaign.read","arguments":{"account":"1234567890","month":"2024-02"},"requestState":"<original handle>"}
```

A successful collection reads again. In the fixture the answer changes to 9123456 micros with the original receipt. The yes covers the rows of the report it was given for: their figures may change. If a campaign, a day or a gap has been added or is gone since, the answer is `approval_evidence_changed` without a report. Ask again without `requestState`. Even dropping an additional saved scope (`budgets:read`) refuses this collection. A retired polling bearer withholds the page. A valid sibling can still collect if the original remains authorised. Retiring the original token or consent closes the read, also after the token expired: the signed retirement is accepted for 31 days. Pause during collection can permanently withdraw the approval. A closed request stays closed, and a fresh consent can only support a new call under current policy.

On refusal discard the report. Check both RPC errors and tool errors, including `unauthenticated`, `agents_paused`, `consent_revoked`, `sponsor_unavailable`, `insufficient_scope` and `approval_authority_lost`. Never assemble partial pages. For inventory use `google:inventory`. For separate inspection use `google:inspect` with the dedicated connection.

```json
{"name":"trivet.campaign.google_state","arguments":{"account":"1234567890","campaignId":"71"}}
```

That call cannot authorise a pause. The [isolated return test](../tests/read-return.mjs) exercises a separately authorised `google:pause` against a synthetic edge. It observes one mutation and the same saved attempt on collection. Keep the durable claim and reconcile with fresh inspection. A completed mutation can return its original result, including private fields, to a currently authorised collector. A matching evidenced charge counts once at the daily limit. The [broker test](../tests/campaign-review.test.mjs) retains the full charge and blocks another purchase and collection under a changed policy at the ceiling. A receipt can still describe an unknown provider outcome. Never resubmit to resolve uncertainty.

## What remains visible

Business reads check authority around native execution and again after audit. An approved reread checks both bindings together in D1. Outbound checks cannot recall a dispatched request or undo provider observation, local reconciliation or audit. Delivery can lag. A transient change between observations may be invisible unless durably recorded. Sponsor lookups, the final database check and transport delivery are separate operations. Results already sent cannot be withdrawn.

A withheld answer omits the report, links and receipt. A refusal can still reveal decision and rule identifiers, class names, required scopes or a Business policy URL. Pending calls can expose approval metadata. Static instructions and templates may name capabilities unavailable to the caller. Private approval and audit records can outlive access and a successful approval can retain the original report. Protect those stores. Keep bearer material out of storage and logs. Saved authority uses identifying claims and expiry. These Business checks do not extend the same guarantees to independent local credentials.

## Isolation, undo and return

1. Suspend scheduling and pause agents. Block user and agent traffic, approval decisions, subscriptions, jobs and outbound operations. Drain writers and outstanding calls. Keep affected reads, holds, reviews and audit private even under Stop. Independent local operators may still see request details. Preserve signed controls. Reconcile pending or uncertain operations by original identity, key and provider evidence. Defer reversal on unresolved effects.
2. Keep the same origin, configuration, D1 and migrations through 0030, including 0028 and 0029. Preserve claims, usage, evidence, receipts, erasures, reviews, holds, revocations, exclusions, expiry, both Pauses and Stop. For undo keep the retained signed 0.1.26 Worker and assets together in isolation for health only. Its read checks are older. Never rewind data or replay work.
3. Return the matched 0.1.27 Worker and assets together. Check settings before policy, retained controls, native rights, denials, original receipts and fresh authorised reads before reopening. Respect Stop. Resume alone grants nothing. No resource or rollout change is part of this release.

Build the retained source separately and set `TRIVET_PARENT_26` to its absolute `dist/server` path. After the candidate build run `node --experimental-strip-types --test tests/read-return.mjs tests/google-authority.test.mjs tests/receipt.test.mjs`. This uses disposable local D1, signed synthetic deliveries and simulated network edges. The previous build gets only a health request during undo.

## Integration

The recorded Agent Door at `8f6d62fa569828ad87d1a920e490cfd1cd3a4f39` matched its public origin. [Base #984](https://github.com/runeditrun/base/commit/1435e2eb2884e97153e736e4d038c153f3d0a8d8) includes the intervening pipeline dependency on receipt accounting in `audit.ts` from `24e6ce5140a323c5caf5308c82c0aac4ebe01c6d`. Keep those files together. Preserve the Business settings theme import adaptation. No CLI or schema update is needed.
