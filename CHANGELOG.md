# Changes

## 0.1.1

Save a private monthly budget proposal, including no new spend, before connecting an account. Reopen each revision by ID from an agent or **Budget drafts** in the signed-in workspace. An empty budget no longer reports a measured zero or a zero forecast.

**Agent compatibility change.** Request `planning:read` for preparation. Transfer import and restore now use `trivet.transfer.ingest` with `transfer:import`. The old combined `operations:read` grant cannot serve either tool. Historical comparison ingestion still uses `decisions:write`. Apply migration 0026 and follow [Operations](OPERATIONS.md) for recovery.

## 0.1.0

Reconcile Google Ads campaign spend to qualified leads and net receipts. Trace unmatched cash and unexplained spend. Save the evidence and revisit a recommendation without changing ad delivery.

This first installation creates the database tables listed in RELEASE.json. Keep the configuration and database together. Follow OPERATIONS.md to restore a private copy and check the same comparison before resuming use.
