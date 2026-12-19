CREATE TABLE trivet_campaigns (
  id TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  network_id TEXT,
  source TEXT NOT NULL,
  utm TEXT NOT NULL,
  spec TEXT NOT NULL CHECK(json_valid(spec)),
  status TEXT NOT NULL CHECK(status IN ('active','paused','stopped')),
  revision INTEGER NOT NULL CHECK(revision > 0),
  pending TEXT,
  observed TEXT CHECK(observed IS NULL OR json_valid(observed)),
  observed_at TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  actor TEXT NOT NULL,
  actor_id TEXT NOT NULL
);
CREATE INDEX trivet_campaigns_utm ON trivet_campaigns(source, utm);
