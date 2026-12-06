-- Fix list 1 (Puja 06-12-2026): order figures read the Tally sales invoices mapped to each order (supplied =
-- app dispatches or Tally invoices). Index for the per-order lookup on tl_order_links. Additive, idempotent.
CREATE INDEX IF NOT EXISTS tl_order_links_order_idx ON tl_order_links (order_id, tl_table);
