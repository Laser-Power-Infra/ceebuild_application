-- Rule 249 (Puja 13-12-2026): drawing details read for an order whose drawing is not in the Approved Drawing Library are
-- kept on the order (order_id) – the link check accepts an order link too. Idempotent.
ALTER TABLE drawing_features DROP CONSTRAINT IF EXISTS drawing_features_link_chk;
ALTER TABLE drawing_features ADD CONSTRAINT drawing_features_link_chk CHECK (item_bom_id IS NOT NULL OR drawing_id IS NOT NULL OR order_id IS NOT NULL);
