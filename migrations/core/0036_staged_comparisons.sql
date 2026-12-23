-- Comparisons that an import or a deletion is about to save, sent one at a time and saved together.
-- They leave with the transaction that saves them. After work that stopped halfway, the hourly cleanup removes them.
-- Only adds one table. Safe to run again and to renumber.
CREATE TABLE IF NOT EXISTS trivet_staged (
  job TEXT NOT NULL,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  month TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  sources TEXT NOT NULL,
  PRIMARY KEY(job,id)
);
