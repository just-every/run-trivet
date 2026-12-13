CREATE TABLE trivet_budget_drafts (
  id TEXT PRIMARY KEY,
  previous_id TEXT UNIQUE,
  revision INTEGER NOT NULL CHECK(revision > 0),
  recorded TEXT NOT NULL,
  actor TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  proposal TEXT NOT NULL CHECK(json_valid(proposal))
);
