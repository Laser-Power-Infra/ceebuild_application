-- Completion date history + revised date told to the client + inspection "Call due" from the
-- projected readiness (GAPS_m14 WP1 / WP5, 02-12-2026 r3). Additive only.

CREATE TABLE IF NOT EXISTS order_forecast_history (
  id SERIAL PRIMARY KEY,
  snap_date DATE NOT NULL,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  lot_key TEXT NOT NULL,                       -- o<order id> = Full PO, di<id> = DI lot
  lot_label TEXT NOT NULL,
  due_date DATE NULL,
  forecast_date DATE NOT NULL,
  slip_days INT NULL,
  risk_status TEXT NOT NULL,                   -- red | amber | green | grey
  causing_stage TEXT NULL,
  stage_note TEXT NULL,
  ready_from DATE NULL,                        -- projected inspection readiness (earliest)
  ready_to DATE NULL,                          -- projected inspection readiness (latest)
  ready_basis TEXT NULL,                       -- RM | FORECAST
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS order_forecast_history_order_lot_snap_key ON order_forecast_history (order_id, lot_key, snap_date);
CREATE INDEX IF NOT EXISTS order_forecast_history_snap_idx ON order_forecast_history (snap_date);

CREATE TABLE IF NOT EXISTS order_revised_dates (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  lot_key TEXT NOT NULL,
  lot_label TEXT NULL,
  revised_date DATE NOT NULL,
  informed_on DATE NOT NULL,
  forecast_at_time DATE NULL,
  due_at_time DATE NULL,
  ref_mail TEXT NULL,
  told_to TEXT NULL,
  remarks TEXT NULL,
  told_by_id INT NULL,
  told_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL,
  deleted_by_name TEXT NULL,
  delete_reason TEXT NULL
);
CREATE INDEX IF NOT EXISTS order_revised_dates_order_idx ON order_revised_dates (order_id);

CREATE TABLE IF NOT EXISTS completion_date_settings (
  id INT PRIMARY KEY DEFAULT 1,
  factory_lead_min_days INT NOT NULL DEFAULT 20,
  factory_lead_max_days INT NOT NULL DEFAULT 25,
  call_due_from_projection BOOLEAN NOT NULL DEFAULT TRUE,
  snapshot_stale_days INT NOT NULL DEFAULT 3,
  history_days INT NOT NULL DEFAULT 120,
  min_shift_days INT NOT NULL DEFAULT 1,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO completion_date_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Daily snapshot job (writes history only; nothing is sent, auto_send stays OFF).
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order, auto_send) VALUES
  ('completion-forecast-snapshot', 'Expected completion date snapshot', 'SCHEDULED', '30 23 * * *', TRUE,
   'After the day''s production entries: stores the expected completion date per order / lot and the projected inspection readiness (history on the order Overview; Inspection call due flag).',
   'App (writes history only, nothing sent)', 135, FALSE)
ON CONFLICT (job_key) DO NOTHING;
