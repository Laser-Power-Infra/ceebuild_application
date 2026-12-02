-- UI template partials (WP13 / WP14, 02-12-2026 r3): galvanising G-nn lot series, zinc vs norm / pick-up band /
-- own-vehicle trips settings, galv sample marker dot, QC Email PDF log, stores indent register, hourly
-- +15 / +60 min escalation, working-capital month-end snapshots, RM inward open-market NABL TC option.
-- Additive only (IF NOT EXISTS). Apply by hand after a pg_dump backup.

CREATE TABLE IF NOT EXISTS tmpl_settings (
  id INT PRIMARY KEY DEFAULT 1,
  galv_lot_prefix TEXT NOT NULL DEFAULT 'G-',
  galv_lot_from DATE NOT NULL DEFAULT DATE '2026-12-01',  -- OUT challans dated from here get a G-nn lot no.
  zinc_norm_tol_pct NUMERIC(6,3) NOT NULL DEFAULT 0.5,    -- zinc sent vs norm above this % = red (agreed 01-12)
  galv_pickup_band_pct NUMERIC(6,3) NOT NULL DEFAULT 1.0, -- actual zinc pick-up % outside norm % +/- band = flag
  own_vehicle_max_trips_day INT NOT NULL DEFAULT 2,       -- own vehicle V-01: max trips per day
  hourly_satya_min INT NOT NULL DEFAULT 15,               -- no hourly entry by slot end + N min -> Satya
  hourly_puja_min INT NOT NULL DEFAULT 60,                -- no hourly entry by slot end + N min -> Puja
  hourly_satya_to TEXT[] NOT NULL DEFAULT '{}',
  hourly_puja_to TEXT[] NOT NULL DEFAULT '{}',
  qc_email_auto_send BOOLEAN NOT NULL DEFAULT FALSE,      -- QC Email PDF: OFF = draft only, never mailed
  qc_email_to TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT tmpl_settings_one_row CHECK (id = 1)
);
INSERT INTO tmpl_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS galv_lot_nos (
  challan_id INT PRIMARY KEY REFERENCES galv_challans(id) ON DELETE CASCADE,
  lot_no TEXT NOT NULL,
  seq INT NOT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS galv_lot_nos_lot_no_key ON galv_lot_nos (lot_no);

CREATE TABLE IF NOT EXISTS galv_sample_markers (
  in_challan_id INT PRIMARY KEY REFERENCES galv_challans(id) ON DELETE CASCADE,
  marker_dot BOOLEAN NOT NULL DEFAULT FALSE,
  marked_pcs INT NULL,
  colour TEXT NULL,
  remarks TEXT NULL,
  marked_by_name TEXT NULL,
  marked_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS qc_email_sends (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL,
  to_emails TEXT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_key TEXT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',                  -- DRAFT (auto-send OFF) | SENT | FAILED
  error TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS qc_email_sends_order_idx ON qc_email_sends (order_id);

CREATE TABLE IF NOT EXISTS stores_indents (
  id SERIAL PRIMARY KEY,
  indent_no TEXT NOT NULL,
  item_id INT NOT NULL,
  qty NUMERIC(14,3) NOT NULL,
  uom TEXT NULL,
  reason TEXT NULL,
  required_by DATE NULL,
  status TEXT NOT NULL DEFAULT 'RAISED',                 -- RAISED | ORDERED | RECEIVED | CANCELLED
  vendor_name TEXT NULL,
  po_ref TEXT NULL,
  received_qty NUMERIC(14,3) NOT NULL DEFAULT 0,
  remarks TEXT NULL,
  raised_by_name TEXT NULL,
  raised_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  ordered_at TIMESTAMPTZ(6) NULL,
  closed_at TIMESTAMPTZ(6) NULL,
  updated_by_name TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS stores_indents_no_key ON stores_indents (indent_no);
CREATE INDEX IF NOT EXISTS stores_indents_item_idx ON stores_indents (item_id, status);

CREATE TABLE IF NOT EXISTS wc_month_snapshots (
  month TEXT PRIMARY KEY,                                -- yyyy-mm
  receivable NUMERIC(18,2) NULL,
  payable NUMERIC(18,2) NULL,
  rec_as_on DATE NULL,
  pay_as_on DATE NULL,
  captured_by_name TEXT NULL,
  captured_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rm_receipt_nabl (
  receipt_id INT PRIMARY KEY,
  open_market BOOLEAN NOT NULL DEFAULT FALSE,
  nabl_status TEXT NOT NULL DEFAULT 'TO_BE_ARRANGED',    -- TO_BE_ARRANGED | ATTACHED | NOT_NEEDED
  nabl_ref TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('hourly-escalation', 'Hourly entry escalation (+15 Satya / +60 Puja)', 'SCHEDULED', '*/5 * * * *', TRUE, 'No hourly machine entry by slot end + 15 min -> Satya, + 60 min -> Puja (minutes and numbers in tmpl_settings; once per slot / level).', 'App (WhatsApp only when Factory Settings hourly auto-send is ON)', 11),
  ('wc-snapshot', 'Working-capital month-end snapshot', 'SCHEDULED', '30 23 * * *', TRUE, 'Stores the latest Tally T10 / T11 totals for the current month (the last run of the month = month-end) for the 6-month trend.', 'App (no message)', 95)
ON CONFLICT (job_key) DO NOTHING;
