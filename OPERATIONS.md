# Operations

Trivet runs one installation per business on a Worker and a D1 database. The database holds private budget proposals, campaign reports, source records, decisions, policy and audit data. Limit access to the authorised company. The comparison requires no ad credentials or provider effects.

## Installation

Follow the [local guide](README.md) for a private trial. Run `pnpm exec rer deploy --dry-run` to build and check the local deployment plan without provider credentials. Add `--json` to confirm `providerChecked: false` and `deployed: false`. This leaves hosted readiness unverified.

Use the company's approved hosting path, published setup manifest and [setup guide](https://github.com/runeditrun/agent-harness/blob/main/skills/set-up/SKILL.md) for managed installation. Keep configuration and key custody private. Confirm the signed owner claim, health and historical comparison. Use mail-off smoke in an isolated proof.

## Recover a local installation

Freeze writes. Export with `pnpm exec rer export --output exports/installation.rer`. The local archive is readable by its owner and contains sensitive business data. Store it under restricted access with the company's encryption, backup and retention controls.

Restore with `pnpm exec rer import --input exports/installation.rer --yes` into an empty local installation. Set up the destination's own private configuration. The archive omits active sign-in and invitation tokens, sessions and installation grants. Verify the owner can sign in with the destination's authorized credentials and that old links and sessions are refused. Reopen private budgets by ID as well as the original decision and each revision, check sources and totals, and verify the CSV. Retain the original until the recovered copy is checked.

An archive from a prerelease checkout can have a different migration schema and credential inventory. Keep it private. If recovering an archive from a known older checkout, use that exact source in an isolated empty installation to restore it before applying the current migrations. Keep it offline and inaccessible while an authorized operator invalidates restored magic links, invitations and sessions. Establish and verify fresh access, compare decision IDs, totals and CSVs, and create a new current-format archive before use. A direct newer import can refuse an older schema. Use this staged procedure for a 0.1.0 archive as well.

## Update and put back

### Trivet 0.1.33

No migration, new setting or new binding. The store stays at 0031 and rer stays at 0.2.273. The Worker changes. Its copies of Agent Door and access revocation are those of Base `rer-v0.2.275`, commit `f3aeeb683874861ddaa0166e51dd2e4f1f1e34ed`.

After the update, `curl -s https://TOOL/.well-known/oauth-protected-resource/mcp` on a paired installation shows `"bearer_max_lifetime_seconds":86400`. On one held call, `com.runeditrun/approval.expires_at` lies as far ahead as the policy's `wait`, not five minutes. Requests that were already waiting keep the deadline they were given. An expired one stays expired.

For undo, deploy signed 0.1.32 on the same stores, bindings and secrets. There is nothing to undo in the database. A request made on 0.1.33 stays listed, but a yes given after the asking key ended closes it as `approval_authority_lost`. Nothing runs, it stays closed after 0.1.33 returns and the agent must ask again. So tell owners not to answer old requests after an undo. Requests that nobody answered meanwhile are good again after the return. 0.1.32 refuses a day-long key, because it accepts 15 minutes at most. Business reads the metadata again and mints short ones.

### Trivet 0.1.32

No migration. The store stays at 0031. Update rer to 0.2.273 together with the Worker. The Worker gains one scheduled job, at minute 23 of every hour. It lets go of the stored answers of finished calls whose time is over and touches nothing else.

For undo, reject imports that wait for approval, then deploy signed 0.1.31 with rer 0.2.262 on the same stores, bindings and secrets. Months imported in one large call stay readable there. 0.1.31 takes 1 MiB per request and 350,000 characters per file, so a revision of a month with larger files has to wait. Its `leftMicros` counts campaigns of earlier months in full again and has no estimate. Remove the hourly trigger with that deployment, or ignore its errors in the log: 0.1.31 has no scheduled job.

### Trivet 0.1.30

Migration `0031_campaign_decisions.sql` adds the table of campaign decisions. Apply it before the new Worker serves. Without it, campaign reads by `id`, the campaign list and **Campaigns** fail.

For undo, keep the migrated store and never remove 0031 or its table. Check out signed 0.1.29, add the unchanged `migrations/core/0031_campaign_decisions.sql` from this release, build and run `pnpm exec rer deploy` with the same stores, bindings and secrets. Plain 0.1.29 is refused, because the database records a migration that its source does not have. `rer deploy --put-back` accepts only a version with the same migrations, so it does not cross this release.

The 0.1.29 Worker ignores the table and keeps reading, buying, changing and stopping campaigns. Until you return, it has no `trivet.campaign.decide`, no **Campaigns** page and no `commitments`, and it refuses the `refunded` outcome. A held campaign purchase can be approved under either version. Reject a held decision before the undo, because approving it on 0.1.29 refuses it and closes the request. Saved decisions are there again when 0.1.30 returns.

A local archive holds campaigns and their decisions and restores them. Export and restore with 0.1.30. The plain 0.1.29 commands refuse a store or archive that has 0031.

### Trivet 0.1.26

From 0.1.25 retain 0030 and rer 0.2.262. Review existing access before switching. Missing developer tokens no longer block monthly reporting, inspection or pause. Follow the [connection and retained return guide](docs/google-connection.md#upgrade-reversal-and-return).

### Trivet 0.1.25

Keep the matched runtime and existing stores from 0.1.24. No migration. Refresh discovery. Delegate `google:inventory` separately for direct interval reports. Follow [reversal and return](docs/google-inventory.md#reversal-and-return) with the retained build.

### Trivet 0.1.24

From 0.1.23 keep the matched runtime and isolation controls below. Follow the [direct Google pause guide](docs/google-pause.md#upgrade-reversal-and-return). Apply 0030 once to preserve attempts across restarts. Keep the new connection disabled unless explicitly authorised. Reversal leaves Google status unchanged.

### Trivet 0.1.23

Use rer 0.2.262 and the Worker copies of Agent Door and access revocation from Base `8f6d62fa569828ad87d1a920e490cfd1cd3a4f39` together. These steps take precedence over earlier reversal instructions.

1. Stop scheduling work. Match native decisions, budget revisions and campaign requests to their original keys, approvals, audit and independent readback. Verify delivery separately and reserve unresolved exposure. Pause agents. Block ingress outside the Worker for MCP, agent pages and APIs, subscriptions, approvals, relay and all alternate entry points. Drain open streams, calls, approval runners, jobs and old writers. Keep revocation enforcement current and reconcile undelivered withdrawals before reopening. Preserve the store and private settings together.
2. Check migration history and `PRAGMA table_info(agent_door_reviews)`. The 0.1.22 schema already has Business settings, retirement, access revocations and replay aliases in 0019–0023. Apply 0028 (Base 0051) once where review version is absent, then 0029 (0052 including Business Stop) once. Verify existing marks start at version zero and discard previous snapshots. Keep pending reviews. Unbound Business holds close as `approval_unbound`. Interrupted executions without results can be uncertain. Never backfill authority, reset a claim, reopen a closed hold or replay an effect.
3. Switch all writers, Worker and assets together. Verify the withdrawal triggers, Stop, Pause, sponsor access and outstanding token denials, review versions, original receipts, usage and erasure state. Inspect unresolved work before enabling currently authorised calls. Keep Google reporting under prior consent and its existing per-request limits.
4. For a retained return, drain again. Keep **all** traffic and writers away from the old door at the routing boundary even under Stop or Pause. The old code can expose facts and cannot enforce the new approval rules. Run the matched 0.1.22 Worker and assets in isolation with health checks only. Retain the migrated database, policies, revocations, tombstones, aliases, holds, original evidence and usage. Never rewind schema or data. If isolation, compatibility or reconciliation fails, stay closed and correct forward. Restore 0.1.23 or its corrected successor, verify the preserved state and discard stale snapshots before resuming.

Rehearse with `TRIVET_PARENT_22` pointing at the retained 0.1.22 `dist/server` and run `node --test tests/receipt-return.mjs` after building the candidate. This uses synthetic local D1 and sends only health checks to the retained build after migration.

### Earlier editions

Migration 0026 adds a separate table for private budget revisions. Freeze writes and preserve the database and configuration together before updating. Keep the new database, including audit and draft rows, even if restoring the previous code. The old code cannot open or archive those proposals. Reapply the update against the preserved database to recover access. A database rewind loses subsequent writes.

Version 0.1.0 accepts the combined `operations:read` scope for transfer import and restore. Keep agents paused during any rollback. Reconcile outstanding grants, held calls and scope classification with the version actually served before resuming. The [agent guide](docs/agents.md#scope-boundaries) lists the changed scopes.

## Recover a hosted installation

Hosted recovery remains unqualified. The application archive commands and credential filters apply only to local archives. An in-place D1 [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) rollback can lose later writes and restore earlier magic links, invitations or sessions. Keep the original storage and current routing intact.

A hosting operator needs an authorized procedure in an isolated target that proves the prior links, invitations and sessions all fail before any routing change. Verify fresh authorized access, Pause, role policy, migrations, original comparison IDs and exports. Preserve the exact signed code, bindings and private key custody. The local checks do not qualify a hosted rollback or remote disaster recovery, and no hosted restore was performed.
