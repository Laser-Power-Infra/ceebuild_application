-- Part drawing double check (Puja 21-12-2026): two independent AI readings of the approved sheet vs our part drawing.
CREATE TABLE IF NOT EXISTS part_drawing_checks (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL,
  drawing_file_id INTEGER NOT NULL,
  approved_file_id INTEGER,
  mark_no TEXT NOT NULL,
  features JSONB NOT NULL,
  reading_a JSONB,
  model_a TEXT,
  reading_b JSONB,
  model_b TEXT,
  result TEXT NOT NULL,
  diffs JSONB,
  summary TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS part_drawing_checks_order_mark ON part_drawing_checks (order_id, mark_no);
CREATE INDEX IF NOT EXISTS part_drawing_checks_file ON part_drawing_checks (drawing_file_id);
