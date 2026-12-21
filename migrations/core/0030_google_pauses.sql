-- Never reuse a dispatch, even after the door's receipt retention window.
-- Attribution stays in the native audit, linked by operation.
CREATE TABLE trivet_google_pauses (
  request TEXT PRIMARY KEY,
  operation TEXT NOT NULL,
  resource TEXT NOT NULL,
  started TEXT NOT NULL,
  response TEXT,
  confirmed TEXT
);
CREATE UNIQUE INDEX trivet_google_pending ON trivet_google_pauses(resource) WHERE confirmed IS NULL
  AND coalesce(response,'') NOT IN ('invalid_request','rate_limited','access_denied');
CREATE INDEX trivet_google_history ON trivet_google_pauses(resource);
