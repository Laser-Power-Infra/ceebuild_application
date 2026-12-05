-- Takeover date + ready-stock list (Puja 05-12-2026, contractor bill check point 9). Admin -> Company profile: the
-- takeover date and the takeover ready-stock list (upload); saving either re-runs the monthly mass balance and the
-- contractor bill checks (results stored in ready_stock_runs). Until both are filled: start 01-04-2025 (earliest Tally
-- data), ready stock from the mass balance only, every result "provisional". NEW TABLES ONLY.

CREATE TABLE IF NOT EXISTS takeover_settings (
  id                 INT PRIMARY KEY DEFAULT 1,
  takeover_date      DATE,
  provisional_start  DATE NOT NULL DEFAULT DATE '2025-04-01',
  list_file_key      TEXT,
  list_file_name     TEXT,
  list_uploaded_by   TEXT,
  list_uploaded_at   TIMESTAMPTZ,
  updated_by_name    TEXT,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT takeover_settings_one_row CHECK (id = 1)
);
INSERT INTO takeover_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Ready stock at the takeover date (finished / semi-finished made before the takeover), one row per line of the list.
CREATE TABLE IF NOT EXISTS ready_stock_lots (
  id             SERIAL PRIMARY KEY,
  mark_no        TEXT NOT NULL,
  section_key    TEXT,
  section_label  TEXT,
  length_mm      INT,
  pcs            INT,
  kg             NUMERIC(14,3) NOT NULL,
  order_ref      TEXT,
  remarks        TEXT,
  active         BOOLEAN NOT NULL DEFAULT TRUE,   -- a new upload replaces the list (old rows kept inactive)
  uploaded_by    TEXT,
  uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ready_stock_lots_mark_idx ON ready_stock_lots (mark_no) WHERE active;

-- Lines of a contractor bill (acc_contractor_bills), as claimed: the per-kg lines are checked against ready stock.
CREATE TABLE IF NOT EXISTS contractor_bill_lines (
  id           SERIAL PRIMARY KEY,
  bill_id      INT NOT NULL,
  line_no      INT NOT NULL DEFAULT 1,
  description  TEXT NOT NULL,
  uom          TEXT,
  qty          NUMERIC(16,3),
  rate         NUMERIC(14,4),
  amount       NUMERIC(16,2),
  period_from  DATE,
  period_to    DATE,
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contractor_bill_lines_bill_idx ON contractor_bill_lines (bill_id);

-- Every run of the mass balance + bill checks (on save of the takeover date / list, or by hand).
CREATE TABLE IF NOT EXISTS ready_stock_runs (
  id            SERIAL PRIMARY KEY,
  run_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  run_by        TEXT,
  reason        TEXT,
  start_date    DATE NOT NULL,
  provisional   BOOLEAN NOT NULL,
  months        JSONB NOT NULL DEFAULT '[]',
  bills         JSONB NOT NULL DEFAULT '[]',
  note          TEXT
);
