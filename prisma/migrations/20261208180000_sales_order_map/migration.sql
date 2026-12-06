-- Tally sales <-> app order mapping (Puja 06-12-2026). Additive only.
--   order_ref_aliases    a Tally order ref saved on an app order after a confirmed link, so later invoices map by themselves
--   tally_sale_no_order  Tally sales vouchers with no order ("No order – scrap / misc sale"); they drop out of the tile
-- Links themselves stay in tl_order_links (linked_by_name "Auto – …" = rule, "AI – …" = AI, kept for Puja's review).
CREATE TABLE IF NOT EXISTS order_ref_aliases (
  id             SERIAL PRIMARY KEY,
  order_id       INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  alias          TEXT NOT NULL,
  alias_key      TEXT NOT NULL,
  source         TEXT NOT NULL DEFAULT 'TALLY_SALES',
  tl_sales_guid  TEXT,
  set_by_name    TEXT,
  set_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS order_ref_aliases_key ON order_ref_aliases (alias_key);
CREATE INDEX IF NOT EXISTS order_ref_aliases_order ON order_ref_aliases (order_id);

CREATE TABLE IF NOT EXISTS tally_sale_no_order (
  id             SERIAL PRIMARY KEY,
  tl_sales_guid  TEXT NOT NULL,
  reason         TEXT NOT NULL,
  remark         TEXT,
  set_by_name    TEXT,
  set_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS tally_sale_no_order_guid ON tally_sale_no_order (tl_sales_guid);

INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('SALES_MAP_DAYS', 'Tally sales -> order: ± days to an app invoice / dispatch', 7, NULL, 'days', false, 'Date window for invoice no. by number part and for party + kg + date.'),
  ('SALES_MAP_AI_MAX', 'Tally sales -> order: AI picks per run', 20, NULL, 'vouchers', false, 'AI only ranks the candidates of unclear vouchers; its links stay in the AI review list for Puja. 0 = no AI.')
ON CONFLICT ("key") DO NOTHING;
