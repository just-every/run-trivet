# Operations

Trivet runs one installation per business on a Worker and a D1 database. The database holds private campaign reports, source records, decisions, policy and audit data. Limit access to the authorised company. The comparison requires no ad credentials or provider effects.

## Installation

Follow the [local guide](README.md) for a private trial. Run `pnpm exec rer deploy --dry-run` to build and check the local deployment plan without provider credentials. Add `--json` to confirm `providerChecked: false` and `deployed: false`. This leaves hosted readiness unverified.

Use the company's approved hosting path, published setup manifest and [setup guide](https://github.com/runeditrun/agent-harness/blob/main/skills/set-up/SKILL.md) for managed installation. Keep configuration and key custody private. Confirm the signed owner claim, health and historical comparison. Use mail-off smoke in an isolated proof.

## Recover a local installation

Freeze writes. Export with `pnpm exec rer export --output exports/installation.rer`. The local archive is readable by its owner and contains sensitive business data. Store it under restricted access with the company's encryption, backup and retention controls.

Restore with `pnpm exec rer import --input exports/installation.rer --yes` into an empty local installation. Set up the destination's own private configuration. The archive omits active sign-in and invitation tokens, sessions and installation grants. Verify the owner can sign in with the destination's authorized credentials and that old links and sessions are refused. Reopen the original decision and each revision, check sources and totals, and verify the CSV. Retain the original until the recovered copy is checked.

## Recover a hosted installation

Use the hosting operator's approved D1 recovery procedure. Application archive commands are local. A hosted D1 backup or [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) can retain credentials and outstanding links. Before routing traffic, keep writes frozen and have the authorized hosting operator ensure restored sessions, invitations and sign-in tokens are invalidated using the approved identity recovery procedure. Preserve separately the exact signed code, binding assignments, migration history and key custody needed to read the restored data. Do not put raw database exports or keys in Git.

Verify recovery in an authorized isolated target before changing routing. Check authentication, Pause and current role policy, migrations, original comparison IDs, sources, reports and the export. Retain the previous database until the checks pass. The repository's checks do not prove a remote disaster recovery drill or provider backup policy.
