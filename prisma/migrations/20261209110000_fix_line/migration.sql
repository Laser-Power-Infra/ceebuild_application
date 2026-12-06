-- M14 "Fix line" on Approve indent lines (Puja 06-12-2026): every fix of a BOM line (fields, reason, reference
-- document) and every change of the drawing record ("BOM is right – update drawing record") with its old value.
-- Additive, idempotent.
CREATE TABLE IF NOT EXISTS bom_line_fixes (
  id            SERIAL PRIMARY KEY,
  order_id      INTEGER NOT NULL,
  bom_piece_id  INTEGER NOT NULL,
  -- FIX | BOM_RIGHT | DRAWING_RIGHT
  kind          TEXT NOT NULL,
  before        JSONB,
  after         JSONB,
  reason        TEXT NOT NULL,
  ref_doc_key   TEXT,
  ref_doc_name  TEXT,
  -- The line the fix was made on when applied to a similar line.
  from_piece_id INTEGER,
  indent_note   TEXT,
  by_id         INTEGER,
  by_name       TEXT NOT NULL,
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bom_line_fixes_piece_idx ON bom_line_fixes (bom_piece_id);
CREATE INDEX IF NOT EXISTS bom_line_fixes_order_idx ON bom_line_fixes (order_id);

CREATE TABLE IF NOT EXISTS approved_drawing_line_history (
  id           SERIAL PRIMARY KEY,
  line_id      INTEGER NOT NULL,
  drawing_id   INTEGER NOT NULL,
  drawing_no   TEXT NOT NULL,
  mark_no      TEXT,
  field        TEXT NOT NULL,
  old_value    TEXT,
  new_value    TEXT,
  reason       TEXT NOT NULL,
  ref_doc_key  TEXT,
  order_id     INTEGER,
  bom_piece_id INTEGER,
  by_name      TEXT NOT NULL,
  created_at   TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS approved_drawing_line_history_drawing_idx ON approved_drawing_line_history (drawing_id);
