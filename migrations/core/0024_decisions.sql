CREATE TABLE trivet_decisions (
  id TEXT PRIMARY KEY,
  recorded TEXT NOT NULL,
  actor TEXT NOT NULL,
  account TEXT NOT NULL,
  month TEXT NOT NULL,
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
  sources TEXT NOT NULL CHECK(json_valid(sources))
);
CREATE INDEX trivet_month ON trivet_decisions(account, month, recorded DESC);
