CREATE TABLE trivet_campaign_decisions (
  id TEXT PRIMARY KEY,
  campaign TEXT NOT NULL,
  request TEXT NOT NULL,
  recorded TEXT NOT NULL,
  choice TEXT NOT NULL CHECK(choice IN ('keep','change','pause','stop')),
  reasons TEXT NOT NULL,
  revisit TEXT,
  evidence TEXT NOT NULL CHECK(json_valid(evidence)),
  actor TEXT NOT NULL,
  actor_id TEXT NOT NULL
);
CREATE INDEX trivet_campaign_decisions_campaign ON trivet_campaign_decisions(campaign);
