-- Legacy cycle (Puja 06-12-2026: "i want respective purchase order mapped to it and stock assigned entries to be
-- processed mapped to sales only then the old cycle will close"). Backward record per LEGACY indent line of an old /
-- closed / supply-history order: indent line -> purchase (PO no. / Tally purchase voucher) -> received -> stock
-- assigned to the order + mark -> sold (Tally sales vouchers linked to the order, FIFO by date). A record only: it is
-- a separate table so it never shows in live stock, open indent MT, RM pending, cockpit or cash flow.
-- Written by the Maintenance job BOM_BACKFILL_0612 (created_by_name system:maint#<run>, removed by its Undo).
-- Additive only.
CREATE TABLE IF NOT EXISTS legacy_cycle_entries (
  id                   SERIAL PRIMARY KEY,
  order_id             INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  indent_id            INTEGER,
  indent_line_id       INTEGER,
  register_line_id     INTEGER,
  mark_no              TEXT,
  section_key          TEXT,
  po_ref               TEXT,
  supplier             TEXT,
  -- tl_purchase.id of the confirming Tally purchase voucher line(s)
  tl_purchase_ids      BIGINT[] NOT NULL DEFAULT '{}',
  received_kg          NUMERIC(16, 3) NOT NULL DEFAULT 0,
  assigned_kg          NUMERIC(16, 3) NOT NULL DEFAULT 0,
  sold_kg              NUMERIC(16, 3) NOT NULL DEFAULT 0,
  -- tl_sales.id of the Tally sales voucher lines the assigned kg went out on
  tl_sales_ids         BIGINT[] NOT NULL DEFAULT '{}',
  -- PO_MAPPED | PO_FROM_REGISTER | PO_TO_CONFIRM | OLD_STOCK
  po_status            TEXT NOT NULL,
  -- CLOSED | OPEN | PO_TO_CONFIRM
  status               TEXT NOT NULL,
  candidates           JSONB,
  note                 TEXT,
  source               TEXT NOT NULL DEFAULT 'LEGACY_CYCLE',
  created_by_name      TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS legacy_cycle_entries_order ON legacy_cycle_entries (order_id);
CREATE INDEX IF NOT EXISTS legacy_cycle_entries_line ON legacy_cycle_entries (indent_line_id);
