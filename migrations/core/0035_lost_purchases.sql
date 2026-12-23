-- What the lookups for a purchase without an answer found, and who closed it as lost.
-- The campaign itself stays as it was, so a version without this table goes on counting its full cap.
CREATE TABLE trivet_lost_purchases (
  campaign TEXT PRIMARY KEY,
  first_empty TEXT NOT NULL,
  last_empty TEXT NOT NULL,
  lookups INTEGER NOT NULL CHECK(lookups>0),
  closed_at TEXT,
  closed_by TEXT,
  closed_by_id TEXT,
  found_at TEXT,
  told_at TEXT,
  CHECK((closed_at IS NULL)=(closed_by IS NULL))
);
-- Whatever confirms the purchase ends its closing in the same write.
CREATE TRIGGER trivet_lost_purchase_found AFTER UPDATE OF network_id ON trivet_campaigns
  WHEN OLD.network_id IS NULL AND NEW.network_id IS NOT NULL
  BEGIN UPDATE trivet_lost_purchases SET found_at=coalesce(found_at,NEW.updated) WHERE campaign=NEW.id; END;
CREATE TRIGGER trivet_lost_purchase_gone AFTER DELETE ON trivet_campaigns
  BEGIN DELETE FROM trivet_lost_purchases WHERE campaign=OLD.id; END;
