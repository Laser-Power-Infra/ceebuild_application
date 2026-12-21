-- Stock origin (rule 299, Puja 21-12-2026 "har stock / offcut k against mark krna ki ye section kiske against tha"):
-- one row per store bar / offcut (STORE) and cut piece (CUT_PIECE) naming the order it was bought / cut for and how that
-- was decided. AUTO rows are rebuilt daily (job stock-origin); MANUAL rows (Admin) are never overwritten. Additive only.
CREATE TABLE IF NOT EXISTS stock_origin (
  id           SERIAL PRIMARY KEY,
  source_kind  TEXT NOT NULL,
  source_id    INT NOT NULL,
  order_id     INT,
  -- RECORD | BOM_MARK | PURCHASE | PURCHASE_ASSUMED | NOT_TRACED | MANUAL
  basis        TEXT NOT NULL,
  how          TEXT NOT NULL,
  set_by_name  TEXT,
  set_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_origin_key ON stock_origin (source_kind, source_id);
CREATE INDEX IF NOT EXISTS stock_origin_order ON stock_origin (order_id);

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('stock-origin', 'Stock origin – which order every bar / offcut / cut piece was bought or cut for (daily 05:30, Mon–Sat)', 'SCHEDULED', '30 5 * * 1-6', TRUE,
   'Rule 299: own record (reserved indent, job / card of the offcut, cut piece order, parent row) > mark on one live order''s BOM > purchase mapping (RM receipts + Tally purchases linked to an order, same section, on or before the day it came into stock; one order = From purchase, else latest = Assumed) > Not traced. Admin choices kept.',
   'App only', 238)
ON CONFLICT (job_key) DO NOTHING;
