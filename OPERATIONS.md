# Operations

Trivet runs one installation per business on a Worker and a D1 database. The database holds private campaign reports, source records, decisions, policy and audit data. Limit access to the authorised company. The comparison requires no ad credentials or provider effects.

## Installation

Follow the [local guide](README.md) for a private trial. For a managed installation use the published setup manifest and the company's approved hosting path. The owner email and application name come from the company's records. Keep the installation key, session secret and setup token in private settings. The signed claim requires the installation's trusted issuer, application origin and public verification keys. Confirm the claimed owner, sign in, verify health and check the comparison from the application. Never send sign-in links as a test.

## Recovery

Freeze writes and keep the exact source revision, configuration and bindings private. Take a D1 restore point before changing the installation. A portable backup made with `pnpm exec rer export --output exports/installation.rer` contains sensitive business data. Protect it separately. Restore with `pnpm exec rer import --input exports/installation.rer --yes` only into an empty destination with the required private configuration. Verify the owner, re-establish authorised connections, compare decision IDs and source totals, and confirm old sessions do not work. Keep the original installation intact until verification completes.

For an initial installation failure, stop routing to it and preserve its database. There is no earlier Trivet release. Restore the same signed source and matching settings, verify migration history and recheck the saved period before resuming. Avoid overwriting any later writes.
