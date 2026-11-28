-- Job cards (Puja 28-11-2026): factory starts production only on bars reserved in the plan
CREATE TABLE IF NOT EXISTS production_cards (
  id SERIAL PRIMARY KEY,
  card_no TEXT NOT NULL UNIQUE,
  job_id INT NOT NULL REFERENCES production_jobs(id) ON DELETE CASCADE,
  bars INT NOT NULL CHECK (bars > 0),
  status TEXT NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS', 'CLOSED')),
  machine_code TEXT,
  started_by_name TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  close_note TEXT
);
CREATE INDEX IF NOT EXISTS production_cards_job_idx ON production_cards(job_id);
ALTER TABLE production_job_bookings ADD COLUMN IF NOT EXISTS card_id INT REFERENCES production_cards(id) ON DELETE SET NULL
