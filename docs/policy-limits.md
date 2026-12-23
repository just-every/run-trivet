# Check a policy limit before acting

Reload every open **Agents** page after the Worker update. A stale editor, custom client or signer can round a number or discard a duplicate name before sending it. The Worker can only check the bytes it receives. Check the original JSON before displaying, hashing, signing or serializing it. A digest cannot recover lost digits or establish the units of an old limit.

If the source or scale is uncertain, **hold affected approvals, actions and paid reads**. Pause agents and isolate those paths externally, including scheduled work. Compare the original authorised text, units, accepted revision, usage, withdrawals and receipts with the owner. Keep the hold if evidence is missing. Never round, convert, reissue, raise a limit or retry a purchase to resolve uncertainty. The [campaign accounting rules](campaigns.md) still apply. In particular, a 25,000,001 micro USD cap still counts as 2,501 minor units against policy. A private budget proposal grants no spending authority.

## Worked calls on a disposable store

A standalone owner can open **Agents → Edit policy document**. The editor sends the original text inside the following same-origin request. This synthetic example blocks all classes. Do not replace a working policy with it.

```http
PUT /agents/api/policy
Content-Type: application/json

{"document":{"schema":"rer-agent-policy/1","catalogue":"rer-agent-classes/1","rules":[{"id":"limit","class":"money","seed":"trivet","do":"blocked","max_per_day":{"amount":250e-1,"currency":"USD"}},{"id":"default","class":"*","do":"blocked"}],"spend":{"none":true}}}
```

Read back with `GET /agents/api/policy`. The exact value is 25. Saving the equivalent integer leaves the revision unchanged. Repeat with `max` for an individual action. Keep `seed` on daily rules.

On a paired installation the local PUT returns 409. Deliver signed settings at `/api/rer/business-settings` first. Match issuer, origin, installation and Business as described in [paired reads](read-authority.md). The authorised sender posts `{"policy":"<original compact JWS>"}` to `/api/rer/agent-policy` with the signed revision and original document inside that envelope. On success compare `Rer-Adopted-Policy-Sha256` and the owner's `GET /agents/api/policy/head` field `head.policy_sha256` with SHA-256 of the entire original compact string. A body over 3 MiB gets HTTP 413 before it is parsed. The canonical document digest serves a separate purpose. A delegated agent cannot use an MCP bearer to change policy.

| Input for either amount | Expected on both paths |
| --- | --- |
| `0`, `1`, `250e-1`, `8589934592` | Exact nonnegative safe integers remain valid |
| `1e-400`, `1.0000000000000000001`, `8589934591.9999999` | HTTP 400 even when the signed revision matches the rounded number |
| `"amount":24,"amou\u006et":25` | HTTP 400 because both names decode to the same field |

Expect `policy_document_invalid` at `$.rules[0].max_per_day.amount` or `$.rules[0].max.amount`. Check the retained head, revision and prior receipt. Rejections produce no adoption receipt. Never infer success from a previous receipt. Preserve native roles, original consent, scope and approval evidence. A refusal may still reveal the failing path or rule. Keep snapshots, signatures and approval details private.

## Isolated undo and return

1. Stop scheduling, pause agents, block ingress and egress outside the Worker and drain requests. Fence editors, policy senders, approvals, subscriptions and background jobs. Keep Stop and its evidence intact. Reconcile outstanding effects by original identity, key and independent evidence. Do not replay work.
2. For undo use the retained parent `5803fadb29a9d142de27ee9808901330be9a3aae` with its matching assets and copy records for isolated health checks only. Old builds can accept ambiguous limits even while agents are paused. Keep external isolation throughout. Preserve origin, configuration, D1, migrations, both Pauses, Stop, exclusions, erasures, holds, histories, usage and receipts. Never rewind the store.
3. Return the exact-input Worker and matching assets together. Verify retained settings before policy, the original receipt, denials and withdrawals. Reload editors and check signers. Validate fresh authorised reads only after reconciliation and permission to resume. Resume cannot widen access or restore a withdrawn approval.

## Local evidence · 2026-12-21T09:10:25Z

[Base #986](https://github.com/runeditrun/base/commit/a4296239a5b7a8d19e17061349beafafc770cedb) changes only `policy-input.ts`, `policy-store.ts` and `page-style.ts` in the copied runtime relative to `1435e2eb2884e97153e736e4d038c153f3d0a8d8`. All recorded Agent Door files matched their public origins. Trivet keeps the Business settings theme import, pairing, mixed read checks and receipt accounting. No migration or CLI change.

Build the parent separately. After building the candidate, set `TRIVET_PARENT_27` to the parent’s absolute `dist/server` path and `CHROMIUM_PATH` to local Chromium. Run `node --experimental-strip-types --test tests/policy-input.test.mjs tests/policy-return.mjs`. The journeys check original editor bytes, signed and local refusals on populated D1, a pending approval, a private draft and an isolated health-only reversal. They use synthetic identities and a simulated reporting edge. They cannot certify older clients, live delivery or external isolation.
