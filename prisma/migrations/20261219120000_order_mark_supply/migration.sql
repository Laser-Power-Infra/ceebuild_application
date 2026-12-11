-- Supply per order + mark recorded without a dispatch (Puja 11-12-2026, OZ26826-003 / OZ26D08-001; Maintenance job
-- ORDER9_SPLIT_1112, rule 236). Additive and idempotent.
--   kind SUPPLIED      = pcs of the mark supplied and billed before the app had mark-wise dispatch (legacy supply,
--                        e.g. "Supplied – legacy dispatch (billed, invoices mapped)") – counted as supplied / dispatched
--                        by the open-qty netting; NOT a dispatch: no challan, e-way bill or invoice is made from it.
--   kind SHORT_SUPPLY  = pcs of the mark still owed on THIS order (label only, e.g. "Short supply – to be supplied
--                        against OZ26826-003"); never counted as supplied.
-- invoice_refs / tl_sales_ids = the Tally sales invoices (mapped to the order in tl_order_links) the supply went on.
-- Plain read: SELECT order_id, upper(btrim(mark_no)) AS mark, sum(pcs) FROM order_mark_supply
--             WHERE active AND kind = 'SUPPLIED' GROUP BY 1, 2;   (code: markSupplyByOrder, src/modules/orders/server/markSupply.ts)
-- Rows of a Maintenance run carry created_by_name system:maint#<run> (its Undo deletes them); a row is never edited –
-- a correction switches it off (active = false, edit_logs) and adds a new one.
CREATE TABLE IF NOT EXISTS order_mark_supply (
  id               SERIAL PRIMARY KEY,
  order_id         INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  mark_no          TEXT NOT NULL,
  bom_piece_id     INTEGER,
  kind             TEXT NOT NULL,
  pcs              INTEGER NOT NULL,
  sets             NUMERIC(14, 3),
  kg               NUMERIC(16, 3),
  source           TEXT NOT NULL,
  label            TEXT NOT NULL,
  invoice_refs     TEXT[] NOT NULL DEFAULT '{}',
  tl_sales_ids     BIGINT[] NOT NULL DEFAULT '{}',
  note             TEXT,
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT order_mark_supply_kind_chk CHECK (kind IN ('SUPPLIED', 'SHORT_SUPPLY')),
  CONSTRAINT order_mark_supply_pcs_chk CHECK (pcs >= 0)
);
CREATE INDEX IF NOT EXISTS order_mark_supply_order_idx ON order_mark_supply (order_id) WHERE active;
