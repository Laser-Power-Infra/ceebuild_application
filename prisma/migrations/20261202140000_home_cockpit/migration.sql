-- Home cockpit (Puja 01-12-2026, msgs 10-12): follow-up log, forecast settings, supplier promised date.

-- Every "Follow up" click (mail / WhatsApp draft opened) on a follow-up line. item_key identifies the
-- awaited item, e.g. drawing:12, qap:3, call:7, notice:4, flag:INDENT_NO_RECEIPT:5.
CREATE TABLE IF NOT EXISTS cockpit_followup_log (
  id SERIAL PRIMARY KEY,
  item_key TEXT NOT NULL,
  order_id INTEGER,
  who TEXT,
  what TEXT,
  channel TEXT NOT NULL DEFAULT 'MAIL',
  note TEXT,
  by_name TEXT,
  followed_up_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cockpit_followup_log_key_idx ON cockpit_followup_log (item_key, followed_up_at DESC);

-- One row (id = 1): defaults used by the "Deliveries at risk" forecast and the cockpit flags.
CREATE TABLE IF NOT EXISTS cockpit_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  rm_default_days INTEGER NOT NULL DEFAULT 15,
  default_daily_kg NUMERIC(12, 2) NOT NULL DEFAULT 5000,
  galv_default_days INTEGER NOT NULL DEFAULT 7,
  inspection_notice_wd INTEGER NOT NULL DEFAULT 3,
  inspection_visit_days INTEGER NOT NULL DEFAULT 1,
  dispatch_days INTEGER NOT NULL DEFAULT 1,
  amber_days INTEGER NOT NULL DEFAULT 3,
  action_amber_days INTEGER NOT NULL DEFAULT 2,
  followup_flag_wd INTEGER NOT NULL DEFAULT 2,
  output_window_days INTEGER NOT NULL DEFAULT 30,
  updated_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO cockpit_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Supplier's promised date for the RM of an issued indent (forecast RM stage).
ALTER TABLE rm_indents ADD COLUMN IF NOT EXISTS supplier_promised_date DATE;
