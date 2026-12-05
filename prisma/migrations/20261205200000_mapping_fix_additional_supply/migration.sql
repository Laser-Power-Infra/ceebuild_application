-- R93–R96 mapping fix (Puja 05-12-2026): additional-supply lots on the original order (short supply from a
-- wrong indent), their cost (loss) lines, the mapping source kept on a production entry, and the indent
-- root cause. Additive only.

CREATE TABLE IF NOT EXISTS additional_supply_lots (
  id                  SERIAL PRIMARY KEY,
  lot_no              TEXT NOT NULL UNIQUE,
  order_id            INTEGER NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  -- Same references as the original supply.
  po_ref              TEXT,
  mc_ref              TEXT,
  invoice_ref         TEXT,
  received_at         TEXT,
  received_on         DATE,
  -- WRONG_INDENT (mark missing / under-quantified in the BOM / indent) | DISPATCH_SHORT (packing / dispatch)
  cause               TEXT NOT NULL,
  cause_note          TEXT,
  -- BOM revision that corrects it (e.g. "Rev 2 28-11-2026").
  bom_rev             TEXT,
  -- Root cause on the original indent.
  indent_id           INTEGER,
  indent_no           TEXT,
  indent_missing      TEXT,
  indent_prepared_by  TEXT,
  indent_approved_by  TEXT,
  indent_date         DATE,
  billing_note        TEXT,
  source_mail         TEXT,
  -- OPEN | DISPATCHED | CLOSED
  status              TEXT NOT NULL DEFAULT 'OPEN',
  created_by_name     TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS additional_supply_lots_order_idx ON additional_supply_lots (order_id);

CREATE TABLE IF NOT EXISTS additional_supply_lot_lines (
  id            SERIAL PRIMARY KEY,
  lot_id        INTEGER NOT NULL REFERENCES additional_supply_lots(id) ON DELETE CASCADE,
  mark_no       TEXT NOT NULL,
  section_key   TEXT NOT NULL,
  section_label TEXT,
  length_mm     INTEGER NOT NULL,
  qty_short     INTEGER NOT NULL,
  note          TEXT
);
CREATE INDEX IF NOT EXISTS additional_supply_lot_lines_lot_idx ON additional_supply_lot_lines (lot_id);

-- Loss lines booked to the original order (material, cutting, galvanising, freight); amount null = rate missing.
CREATE TABLE IF NOT EXISTS additional_supply_cost_lines (
  id          SERIAL PRIMARY KEY,
  lot_id      INTEGER NOT NULL REFERENCES additional_supply_lots(id) ON DELETE CASCADE,
  head        TEXT NOT NULL,
  kg          NUMERIC(14,3),
  rate        NUMERIC(14,4),
  rate_ref    TEXT,
  amount      NUMERIC(14,2),
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Production entry: the additional-supply lot line it is booked to, and the mapping source (BOM line / plan row / mail id).
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS addl_lot_line_id INTEGER;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS map_source TEXT;
CREATE INDEX IF NOT EXISTS production_entry_addl_lot_idx ON production_entry (addl_lot_line_id);
