-- "Map to order" on Flags to Puja (Puja 05-12-2026). Pieces cut outside / beyond a card are short supply of an order:
-- each mapping (split across orders allowed) is one row. AUTO = within Puja's rules (same section + length, pcs within
-- the pending balance) and booked at once; PENDING_ADMIN = mismatch, booked only when an Admin approves. Pieces of a
-- flag not in AUTO / PENDING_ADMIN / APPROVED rows are "cut – free" stock. Additive only.
CREATE TABLE IF NOT EXISTS flag_allocations (
  id                   SERIAL PRIMARY KEY,
  exception_id         INT NOT NULL,
  entry_id             INT,
  order_id             INT NOT NULL,
  bom_piece_id         INT,
  mark_no              TEXT NOT NULL,
  section_key          TEXT,
  length_mm            INT,
  pieces               INT NOT NULL CHECK (pieces > 0),
  status               TEXT NOT NULL,
  rule_note            TEXT,
  production_entry_id  INT,
  created_by_name      TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by_name      TEXT,
  decided_at           TIMESTAMPTZ,
  decision_note        TEXT
);
CREATE INDEX IF NOT EXISTS flag_allocations_exception_idx ON flag_allocations (exception_id);
CREATE INDEX IF NOT EXISTS flag_allocations_status_idx ON flag_allocations (status);
