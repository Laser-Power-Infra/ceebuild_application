-- Stock-based production plan with cuts and drawing operations, done / pending per job line (Puja 28-11-2026)
CREATE TABLE IF NOT EXISTS production_jobs (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  job_no TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('STOCK', 'RECEIPT', 'NEW_RM')),
  source_id INT,
  source_ref TEXT,
  section_key TEXT NOT NULL,
  section_label TEXT,
  bar_length_mm INT,
  bars INT NOT NULL DEFAULT 0,
  bars_pulled INT NOT NULL DEFAULT 0,
  pattern JSONB,
  cuts_per_bar INT NOT NULL DEFAULT 0,
  remnant_mm INT NOT NULL DEFAULT 0,
  scrap_mm INT NOT NULL DEFAULT 0,
  cut_method TEXT,
  location TEXT,
  planned_date DATE,
  shift TEXT,
  hold_reason TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS production_jobs_order_idx ON production_jobs(order_id);
CREATE TABLE IF NOT EXISTS production_job_lines (
  id SERIAL PRIMARY KEY,
  job_id INT NOT NULL REFERENCES production_jobs(id) ON DELETE CASCADE,
  mark_no TEXT NOT NULL,
  drawing_no TEXT,
  drawing_rev TEXT,
  drawing_mark TEXT,
  member_name TEXT,
  length_mm INT,
  pieces_planned INT NOT NULL,
  steps JSONB NOT NULL DEFAULT '[]',
  hold_reason TEXT
);
CREATE INDEX IF NOT EXISTS production_job_lines_job_idx ON production_job_lines(job_id);
CREATE TABLE IF NOT EXISTS production_job_bookings (
  id SERIAL PRIMARY KEY,
  job_line_id INT NOT NULL REFERENCES production_job_lines(id) ON DELETE CASCADE,
  entry_date DATE NOT NULL,
  shift TEXT NOT NULL DEFAULT 'A',
  pieces_cut INT NOT NULL DEFAULT 0,
  steps_done JSONB NOT NULL DEFAULT '{}',
  bars_pulled INT NOT NULL DEFAULT 0,
  remnants_returned INT NOT NULL DEFAULT 0,
  remarks TEXT,
  booked_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS production_job_bookings_line_idx ON production_job_bookings(job_line_id);
CREATE TABLE IF NOT EXISTS section_substitutions (
  id SERIAL PRIMARY KEY,
  order_id INT REFERENCES orders(id) ON DELETE CASCADE,
  from_key TEXT NOT NULL,
  to_key TEXT NOT NULL,
  note TEXT,
  approved_on DATE,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
