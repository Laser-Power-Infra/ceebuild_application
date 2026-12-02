-- In-app scheduler (replaces n8n schedules for app-side jobs) + AI spend guard (02-12-2026 r2).
-- Additive only. Apply by hand after a pg_dump backup.

-- ===== Scheduler =====
CREATE TABLE IF NOT EXISTS scheduled_jobs (
  job_key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'SCHEDULED',          -- SCHEDULED (run by the app) | EXTERNAL (stays on n8n)
  schedule TEXT NULL,                              -- 5-field cron in Asia/Kolkata (min hour dom mon dow)
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  description TEXT NULL,
  delivery TEXT NULL,                              -- who delivers the result (app / n8n still sends the text)
  sort_order INT NOT NULL DEFAULT 0,
  auto_send BOOLEAN NOT NULL DEFAULT FALSE,        -- the app mails / WhatsApps the job's result (default OFF)
  mail_to TEXT NULL,                               -- comma list; "ADMINS" = every active Admin user's mail
  whatsapp_to TEXT NULL,                           -- comma list of mobile numbers
  last_run_at TIMESTAMPTZ(6) NULL,
  last_status TEXT NULL,                           -- OK | ERROR
  last_error TEXT NULL,
  last_result TEXT NULL,
  last_duration_ms INT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

ALTER TABLE scheduled_jobs ADD COLUMN IF NOT EXISTS auto_send BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE scheduled_jobs ADD COLUMN IF NOT EXISTS mail_to TEXT NULL;
ALTER TABLE scheduled_jobs ADD COLUMN IF NOT EXISTS whatsapp_to TEXT NULL;

CREATE TABLE IF NOT EXISTS scheduled_job_runs (
  id SERIAL PRIMARY KEY,
  job_key TEXT NOT NULL,
  slot TEXT NOT NULL,                              -- IST minute "2026-12-03T10:00" or "manual-<ms>"
  trigger_kind TEXT NOT NULL DEFAULT 'SCHEDULE',   -- SCHEDULE | MANUAL
  status TEXT NOT NULL DEFAULT 'RUNNING',          -- RUNNING | OK | ERROR
  started_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ(6) NULL,
  duration_ms INT NULL,
  result TEXT NULL,
  error TEXT NULL,
  by_name TEXT NULL,
  host TEXT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS scheduled_job_runs_job_slot_key ON scheduled_job_runs (job_key, slot);
CREATE INDEX IF NOT EXISTS scheduled_job_runs_started_idx ON scheduled_job_runs (started_at);

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('hourly-check', 'Factory hourly check', 'SCHEDULED', '5 * * * *', TRUE, 'Machine-wise hourly check for the latest due shift slot (idempotent per slot).', 'App (WhatsApp only when Factory Settings hourly auto-send is ON)', 10),
  ('production-triggers', 'Inspection triggers (vehicle load ready)', 'SCHEDULED', '15 * * * *', TRUE, 'One inspection notice per vehicle load ready and not offered.', 'App (INSPECTION_NOTICE_AUTO_SEND, default OFF)', 20),
  ('approval-escalations', 'Approval escalations', 'SCHEDULED', '0 * * * *', TRUE, 'Pending approvals past the matrix hours escalate once to the backup.', 'App (escalation WhatsApp switch, default OFF)', 30),
  ('vendor-reminders', 'Vendor discrepancy reminders', 'SCHEDULED', '30 * * * *', TRUE, 'Unacknowledged vendor notices get a reminder.', 'App (VENDOR_NOTIFY + settings switch)', 40),
  ('wa-outbox', 'WhatsApp outbox flush', 'SCHEDULED', '*/10 * * * *', TRUE, 'Sends QUEUED outbox messages (receipt notes); HELD rows never go.', 'App (receipt_note_auto_send, default OFF)', 50),
  ('calibration-due', 'Calibration due alerts', 'SCHEDULED', '0 8 * * *', TRUE, 'Instruments whose alert date has come (once per due date).', 'App (Factory Settings auto-send)', 60),
  ('leakage-checks', 'Leakage checks', 'SCHEDULED', '30 6 * * *', TRUE, 'Zinc vs norm, galvanising out / in, PO rate vs last.', 'App (flags only)', 70),
  ('growth-daily', 'Growth daily run', 'SCHEDULED', '0 8 * * *', TRUE, 'Credentials scan, quote follow-ups, dormant clients, vendor registrations.', 'App mails Puja when auto-send is ON (default OFF)', 80),
  ('usage-summary-daily', 'Users usage summary (daily)', 'SCHEDULED', '0 8 * * *', TRUE, 'Usage summary for Puja (yesterday).', 'App mails Puja when auto-send is ON (default OFF)', 90),
  ('usage-summary-weekly', 'Users usage summary (weekly)', 'SCHEDULED', '5 8 * * 1', TRUE, 'Usage summary for Puja (last week).', 'App mails Puja when auto-send is ON (default OFF)', 91),
  ('cash-alert', '13-week cash alert', 'SCHEDULED', '0 9 * * *', TRUE, 'Weeks below minimum cash (read only).', 'App mails / WhatsApps when auto-send is ON or Accounts CASH_ALERT_AUTO_SEND = 1 (both default OFF)', 100),
  ('collection-reminders', 'Collection reminders', 'SCHEDULED', '0 9 * * *', TRUE, 'Creates the day 0 / 7 / 15 / 30 reminder drafts.', 'Drafts only (worked from Billing > Credit control)', 110),
  ('enquiry-reminders', 'Enquiry reminders', 'SCHEDULED', '0 9 * * *', TRUE, 'Open enquiries needing action (read only).', 'App mails Puja when auto-send is ON (default OFF)', 120),
  ('cockpit-digest', 'Cockpit digest (9 am)', 'SCHEDULED', '0 9 * * *', TRUE, 'Actions to be taken + deliveries at risk (read only).', 'App mails / WhatsApps the digest when auto-send is ON (default OFF)', 130),
  ('scrap-voice', 'Scrap note to the MD (Hindi)', 'SCHEDULED', '0 10 * * *', TRUE, 'Weekly / threshold Hindi scrap note to the MD.', 'App WhatsApps the Hindi text (no text-to-speech in the app) when stores_settings.scrap_voice_auto_send is ON (default OFF) and the MD number is set', 140),
  ('pending-input-reminders', 'Pending input reminders', 'SCHEDULED', '0 10 * * *', TRUE, 'Owners of overdue pending-input lines.', 'App (pending_input_whatsapp_on, default OFF)', 150),
  ('inspection-reminders', 'Inspection call reminders', 'SCHEDULED', '0 10 * * *', TRUE, 'Calls with no date confirmed at 3 and 7 days.', 'App (mail through n8n send-mail webhook)', 160),
  ('dispatch-tracking', 'Dispatch tracking (daily)', 'SCHEDULED', '0 11 * * *', TRUE, 'Drafts one update per in-transit dispatch.', 'Queued only when TRACKING_MAIL_AUTO_SEND = true (default false)', 170),
  ('offer-daily-summary', 'Offer daily summary to Puja', 'SCHEDULED', '0 19 * * *', TRUE, 'Offers sent / would send / held / failed today.', 'App (mail through n8n send-mail webhook)', 180),
  ('powerbi-extract', 'Power BI extract (S11)', 'SCHEDULED', '0 19 * * *', TRUE, 'Daily Power BI extract; failure mailed to Puja.', 'App', 190),
  ('approvals-report', 'Approvals report (monthly)', 'SCHEDULED', '0 7 1 * *', TRUE, 'Last month per approval type (read only).', 'App mails Puja when auto-send is ON (default OFF)', 200),
  ('leakage-summary', 'Leakage summary (monthly)', 'SCHEDULED', '10 7 1 * *', TRUE, 'Last month leakage summary for the MIS (read only).', 'App mails Puja when auto-send is ON (default OFF)', 210),
  ('mis-monthly', 'Monthly MIS (5th)', 'SCHEDULED', '0 9 5 * *', TRUE, 'Generates the previous month MIS (unless locked).', 'App mails Admin users (+ WhatsApp headline) when auto-send is ON and the MIS is locked with approved commentary', 220),
  -- External: need Gmail / Drive / the MySQL mail archive / Gemini through the n8n proxy / sheets – stay on n8n.
  ('po-mails', 'PO mails (read by n8n + Gemini)', 'EXTERNAL', NULL, FALSE, 'GET /api/n8n/po-mails, POST po-intake / po-file. Mail archive + Gemini in n8n.', 'n8n', 500),
  ('enquiry-mails', 'Enquiry mails (read by n8n + Gemini)', 'EXTERNAL', NULL, FALSE, 'GET /api/n8n/enquiry-mails, POST enquiry-intake.', 'n8n', 510),
  ('order-mails', 'Order mail check (n8n + Gemini)', 'EXTERNAL', NULL, FALSE, 'GET /api/n8n/order-mails, POST order-status; order-mail-threads.', 'n8n', 520),
  ('approval-register', 'Approval register mail reader', 'EXTERNAL', NULL, FALSE, 'POST /api/n8n/approval-register (Gmail).', 'n8n', 530),
  ('inspection-reply', 'Inspection reply reader', 'EXTERNAL', NULL, FALSE, 'POST /api/n8n/inspection-reply (Gmail).', 'n8n', 540),
  ('order-drive-folders', 'Order Drive folders', 'EXTERNAL', NULL, FALSE, 'Callback POST /api/n8n/order-drive-folders (Google Drive).', 'n8n', 550),
  ('rm-rate', 'Zinc / RM rate feed', 'EXTERNAL', NULL, FALSE, 'POST /api/n8n/rm-rate (Google Sheet UIC RM RATE).', 'n8n', 560),
  ('erp-import', 'ERP import', 'EXTERNAL', NULL, FALSE, 'POST /api/n8n/erp-import.', 'n8n', 570),
  ('tally-import', 'Tally import', 'EXTERNAL', NULL, FALSE, 'POST /api/n8n/tally-import.', 'n8n', 580),
  ('tender-awards', 'Tender awards feed', 'EXTERNAL', NULL, FALSE, 'POST /api/n8n/tender-awards.', 'n8n', 590),
  ('sync-failure', 'Sync failure alerts', 'EXTERNAL', NULL, FALSE, 'POST /api/n8n/sync-failure (from the sync tools).', 'n8n', 600),
  ('leakage-reading', 'Leakage readings', 'EXTERNAL', NULL, FALSE, 'POST /api/n8n/leakage-reading.', 'n8n', 610),
  ('whatsapp-relay', 'WhatsApp relay', 'EXTERNAL', NULL, FALSE, 'POST /api/n8n/whatsapp (n8n asks the app to send).', 'n8n', 620)
ON CONFLICT (job_key) DO NOTHING;

-- Delivery recipients (Puja by default; MIS to all Admin users). WhatsApp numbers are pending input (Puja's mobile).
UPDATE scheduled_jobs SET mail_to = 'puja.agarwal@laserpowerinfra.com'
  WHERE job_key IN ('cash-alert', 'usage-summary-daily', 'usage-summary-weekly', 'enquiry-reminders', 'cockpit-digest', 'growth-daily', 'approvals-report', 'leakage-summary') AND mail_to IS NULL;
UPDATE scheduled_jobs SET mail_to = 'ADMINS' WHERE job_key = 'mis-monthly' AND mail_to IS NULL;

-- ===== AI spend guard =====
CREATE TABLE IF NOT EXISTS ai_guard_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  label TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO ai_guard_settings (key, value, label) VALUES
  ('ai_budget_inr', '500', 'Monthly AI budget (Rs, calendar month IST). At the budget ALL AI calls pause until an Admin resumes or raises it.'),
  ('usd_inr', '85', 'USD to INR rate for AI prices'),
  ('ai_alert_pct', '80', 'Warning alert at this % of the budget'),
  ('ai_burst_max_per_hour', '30', 'Anomaly: more than N AI calls in one hour'),
  ('ai_refusal_max', '5', 'Anomaly: the same purpose + input refused more than N times in an hour'),
  ('ai_cache_hours', '24', 'Same input (cache key) within N hours returns the stored answer (no new call)'),
  ('ai_alert_whatsapp', '919123835780', 'WhatsApp number for AI budget / anomaly alerts (owner)'),
  ('ai_allowed_purposes', 'po_extract,po_mail_n8n,enquiry_mail_n8n,order_mail_n8n,drawing_capture,bom_check_capture,bom_check_explain,tc_read,ask_ceebuild,poster_image,groq_categorize,groq_explain,groq_explain_ask,groq_structural,costing_bom_extract', 'Allowed AI purposes (comma separated); any other purpose is flagged'),
  ('ai_price_table', '{"gemini-2.5-flash-lite":{"inUsdPerM":0.1,"outUsdPerM":0.4},"gemini-2.5-flash":{"inUsdPerM":0.3,"outUsdPerM":2.5},"gemini-2.5-pro":{"inUsdPerM":1.25,"outUsdPerM":10},"claude-haiku":{"inUsdPerM":1,"outUsdPerM":5},"claude-sonnet":{"inUsdPerM":3,"outUsdPerM":15},"claude-opus":{"inUsdPerM":5,"outUsdPerM":25},"provider:groq":{"inUsdPerM":0,"outUsdPerM":0}}', 'Per-model prices (USD per million tokens / per unit), longest model-prefix match; "provider:<name>" = default for a provider')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS ai_guard_state (
  id INT PRIMARY KEY DEFAULT 1,
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  paused_reason TEXT NULL,
  paused_month TEXT NULL,
  paused_at TIMESTAMPTZ(6) NULL,
  override_month TEXT NULL,                        -- Admin resumed over the budget for this month
  resumed_by_name TEXT NULL,
  resumed_at TIMESTAMPTZ(6) NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO ai_guard_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS ai_calls (
  id SERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  month TEXT NOT NULL,                             -- yyyy-mm IST
  provider TEXT NOT NULL,
  model TEXT NULL,
  purpose TEXT NOT NULL,
  cache_key TEXT NULL,
  status TEXT NOT NULL,                            -- OK | CACHED | REFUSED | ERROR | EXTERNAL
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  units INT NOT NULL DEFAULT 0,
  cost_usd DECIMAL(12, 6) NOT NULL DEFAULT 0,
  cost_inr DECIMAL(12, 4) NOT NULL DEFAULT 0,
  user_id INT NULL,
  user_name TEXT NULL,
  page TEXT NULL,
  ref_table TEXT NULL,
  ref_id INT NULL,
  duration_ms INT NULL,
  flags TEXT NULL,
  error TEXT NULL
);
CREATE INDEX IF NOT EXISTS ai_calls_month_idx ON ai_calls (month);
CREATE INDEX IF NOT EXISTS ai_calls_created_idx ON ai_calls (created_at);
CREATE INDEX IF NOT EXISTS ai_calls_purpose_key_idx ON ai_calls (purpose, cache_key);

CREATE TABLE IF NOT EXISTS ai_call_cache (
  id SERIAL PRIMARY KEY,
  purpose TEXT NOT NULL,
  cache_key TEXT NOT NULL,
  result JSONB NOT NULL,
  hits INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ(6) NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_call_cache_purpose_key ON ai_call_cache (purpose, cache_key);

CREATE TABLE IF NOT EXISTS ai_guard_alerts (
  id SERIAL PRIMARY KEY,
  event_key TEXT NOT NULL,                         -- one alert per event, e.g. WARN80:2026-12, PAUSE:2026-12, BURST:2026-12-03T10
  kind TEXT NOT NULL,                              -- WARN | PAUSE | BURST | REFUSALS | UNLISTED
  message TEXT NOT NULL,
  to_number TEXT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',          -- SENT | FAILED | SKIPPED_TEST | NO_NUMBER | PENDING
  error TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_guard_alerts_event_key ON ai_guard_alerts (event_key);
