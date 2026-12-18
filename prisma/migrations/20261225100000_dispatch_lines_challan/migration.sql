-- Mark-wise dispatch + delivery challan (Puja 18-12-2026, UPCL): a truck can carry some marks of an item and leave others
-- for the next truck, so a dispatch carries one line per mark (pieces, unit wt, kg) and gets its own delivery challan no.
-- (DC/<FY>/<nnnn>) printed from the app right after the entry. Additive and idempotent.
CREATE TABLE IF NOT EXISTS dispatch_lines (
  id           SERIAL PRIMARY KEY,
  dispatch_id  INT NOT NULL REFERENCES dispatches(id) ON DELETE CASCADE,
  item         TEXT,
  mark_no      TEXT NOT NULL,
  part_no      TEXT,
  section      TEXT,
  length_mm    INT,
  pieces       INT NOT NULL,
  unit_wt_kg   NUMERIC(14,3),
  wt_kg        NUMERIC(16,3)
);
CREATE INDEX IF NOT EXISTS dispatch_lines_dispatch_idx ON dispatch_lines (dispatch_id);
CREATE INDEX IF NOT EXISTS dispatch_lines_mark_idx ON dispatch_lines (upper(btrim(mark_no)));

ALTER TABLE dispatches ADD COLUMN IF NOT EXISTS challan_no TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS dispatches_challan_no_key ON dispatches (challan_no) WHERE challan_no IS NOT NULL;
