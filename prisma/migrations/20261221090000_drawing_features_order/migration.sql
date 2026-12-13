-- Rule 249 (Puja 13-12-2026): holes / bends / welds read from an order's own drawing that has no approved drawing
-- library row are kept per order (order_id + mark). Read / written with raw SQL (guarded by an information_schema
-- check), so the app runs before and after this migration. Additive, idempotent – no data changed.
ALTER TABLE drawing_features ADD COLUMN IF NOT EXISTS order_id INTEGER;
CREATE INDEX IF NOT EXISTS drawing_features_order_mark_idx ON drawing_features (order_id, mark_no);
