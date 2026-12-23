CREATE TABLE trivet_orders (
  id TEXT PRIMARY KEY,
  paid_at TEXT,
  currency TEXT NOT NULL CHECK(length(currency)=3),
  amount_minor INTEGER CHECK(amount_minor>0),
  refunded_minor INTEGER NOT NULL DEFAULT 0 CHECK(refunded_minor>=0),
  source TEXT,
  campaign TEXT,
  first_order TEXT,
  received_at TEXT NOT NULL,
  CHECK((paid_at IS NULL)=(amount_minor IS NULL)),
  CHECK(amount_minor IS NULL OR refunded_minor<=amount_minor),
  CHECK(campaign IS NULL OR source IS NOT NULL)
);
CREATE INDEX trivet_orders_paid ON trivet_orders(paid_at);
CREATE INDEX trivet_orders_received ON trivet_orders(received_at);
