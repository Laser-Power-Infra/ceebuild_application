-- Invoice / dispatch copies (user 05-12-2026): attached to the dispatch / invoice entry, read once by OCR (cached per
-- file hash) to fill the entry and its section-wise lines; section lines are traced back to the incoming supplier
-- invoices (receipt lots) for order cost tracking. Additive only.

ALTER TABLE order_documents ADD COLUMN IF NOT EXISTS ref_table  TEXT;
ALTER TABLE order_documents ADD COLUMN IF NOT EXISTS ref_id     INTEGER;
ALTER TABLE order_documents ADD COLUMN IF NOT EXISTS file_hash  TEXT;
ALTER TABLE order_documents ADD COLUMN IF NOT EXISTS ai_extract JSONB;
ALTER TABLE order_documents ADD COLUMN IF NOT EXISTS ai_model   TEXT;
CREATE INDEX IF NOT EXISTS order_documents_ref_idx ON order_documents (ref_table, ref_id);
CREATE INDEX IF NOT EXISTS order_documents_hash_idx ON order_documents (file_hash);

-- Section-wise lines of a dispatch / invoice (read from its copy, confirmed by the user before saving).
CREATE TABLE IF NOT EXISTS dispatch_section_lines (
  id              SERIAL PRIMARY KEY,
  -- dispatches | invoices
  ref_table       TEXT NOT NULL,
  ref_id          INTEGER NOT NULL,
  order_id        INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  section_key     TEXT,
  section_label   TEXT,
  mark_no         TEXT,
  description     TEXT,
  pcs             NUMERIC(14,3),
  wt_kg           NUMERIC(14,3),
  rate            NUMERIC(14,4),
  amount          NUMERIC(16,2),
  source_doc_id   INTEGER,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dispatch_section_lines_ref_idx ON dispatch_section_lines (ref_table, ref_id);
CREATE INDEX IF NOT EXISTS dispatch_section_lines_order_idx ON dispatch_section_lines (order_id);

-- Backward record of everything supplied (user 05-12-2026, last 2 years; scripts/backfill_supplied.ts): one row per
-- supplied register mark – order, BOM line, indent (ERP CIND / app indent / old stock), purchase in (ERP PO / GRN),
-- production backfilled. Re-runs update the row of the same register line.
CREATE TABLE IF NOT EXISTS supplied_trace (
  id                SERIAL PRIMARY KEY,
  register_line_id  INTEGER NOT NULL UNIQUE,
  order_id          INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  po_number         TEXT,
  mark_no           TEXT,
  section_key       TEXT,
  bom_piece_id      INTEGER,
  indent_kind       TEXT,
  indent_no         TEXT,
  app_indent_id     INTEGER,
  purchase          JSONB,
  supplied_pcs      NUMERIC(16,3),
  supplied_kg       NUMERIC(16,3),
  backfilled        JSONB,
  gaps              TEXT[] NOT NULL DEFAULT '{}',
  created_by_name   TEXT,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS supplied_trace_order_idx ON supplied_trace (order_id);
