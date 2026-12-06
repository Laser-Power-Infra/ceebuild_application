-- Orders from Tally – supply history (Puja 06-12-2026). Additive / idempotent (can run from /admin/maintenance).
-- One row per order created from the Tally sales of an old PO: the Tally order ref, the reference sheet's status,
-- PO copy pending flag (cleared by attaching the PO copy) and what the sheet gave (project, Tally SO no., MC).
CREATE TABLE IF NOT EXISTS order_supply_history (
  order_id         integer PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  tally_ref        text NOT NULL,
  sheet_status     text,
  sheet_note       text,
  po_copy_pending  boolean NOT NULL DEFAULT false,
  po_date_source   text,
  tally_so_no      text,
  mc_no            text,
  mc_date          text,
  created_by_name  text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_supply_history_ref ON order_supply_history (tally_ref);
