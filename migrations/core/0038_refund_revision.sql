ALTER TABLE trivet_orders ADD COLUMN refund_revision INTEGER
  CHECK(refund_revision BETWEEN 1 AND 9007199254740991);

-- A rolled-back Worker still tries max(old, incoming). Make that write
-- affect zero rows (its order_conflict response) if it would undo a revision.
CREATE TRIGGER trivet_preserve_refund BEFORE UPDATE OF refunded_minor ON trivet_orders
WHEN OLD.refund_revision IS NOT NULL AND NEW.refunded_minor<>OLD.refunded_minor
  AND (NEW.refund_revision IS NULL OR NEW.refund_revision<=OLD.refund_revision)
BEGIN
  SELECT RAISE(IGNORE);
END;
