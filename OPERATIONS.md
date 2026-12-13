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

Migration 0026 adds a separate table for private budget revisions. Freeze writes and preserve the database and configuration together before updating. Keep the new database, including audit and draft rows, even if restoring the previous code. The old code cannot open or archive those proposals. Reapply the update against the preserved database to recover access. A database rewind loses subsequent writes.

Version 0.1.0 accepts the combined `operations:read` scope for transfer import and restore. Keep agents paused during any rollback. Reconcile outstanding grants, held calls and scope classification with the version actually served before resuming. The [agent guide](docs/agents.md#scope-boundaries) lists the changed scopes.

## Recover a hosted installation

Hosted recovery remains unqualified. The application archive commands and credential filters apply only to local archives. An in-place D1 [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) rollback can lose later writes and restore earlier magic links, invitations or sessions. Keep the original storage and current routing intact.

A hosting operator needs an authorized procedure in an isolated target that proves the prior links, invitations and sessions all fail before any routing change. Verify fresh authorized access, Pause, role policy, migrations, original comparison IDs and exports. Preserve the exact signed code, bindings and private key custody. The local checks do not qualify a hosted rollback or remote disaster recovery, and no hosted restore was performed.
