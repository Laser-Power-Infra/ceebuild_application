-- WP11 logistics extras + WP12 lead intake / social publishing settings (02-12-2026 r3). Additive only.

-- ---------------------------------------------------------------- WP11 logistics
-- Gate arrival / loading / gate out per vehicle indent (detention) and truck photos at loading.
CREATE TABLE IF NOT EXISTS vehicle_trip_logs (
  id SERIAL PRIMARY KEY,
  vehicle_indent_id INT NOT NULL,
  gate_in_at TIMESTAMPTZ(6) NULL,
  loading_start_at TIMESTAMPTZ(6) NULL,
  loading_done_at TIMESTAMPTZ(6) NULL,
  gate_out_at TIMESTAMPTZ(6) NULL,
  photo_keys JSONB NOT NULL DEFAULT '[]',
  detention_hours NUMERIC(8,1) NULL,
  detention_rs NUMERIC(12,2) NULL,
  detention_approved BOOLEAN NOT NULL DEFAULT FALSE,
  detention_approved_by_name TEXT NULL,
  remarks TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS vehicle_trip_logs_indent_key ON vehicle_trip_logs (vehicle_indent_id);

-- Tracking extras: original ETA, long haul, delay alert, POD with package count -> complaint.
CREATE TABLE IF NOT EXISTS dispatch_tracking_ext (
  id SERIAL PRIMARY KEY,
  tracking_id INT NOT NULL,
  original_eta DATE NULL,
  long_haul BOOLEAN NULL,
  delay_days INT NOT NULL DEFAULT 0,
  last_alert_eta TEXT NULL,
  last_alert_at TIMESTAMPTZ(6) NULL,
  pod_requested_at TIMESTAMPTZ(6) NULL,
  pod_received_on DATE NULL,
  pod_packages INT NULL,
  pod_key TEXT NULL,
  pod_shortfall INT NOT NULL DEFAULT 0,
  pod_remarks TEXT NULL,
  complaint_id INT NULL,
  updated_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS dispatch_tracking_ext_tracking_key ON dispatch_tracking_ext (tracking_id);

-- Transporter bills, matched trip-wise (LR no., else vehicle no. + trip date) to the approved indent.
CREATE TABLE IF NOT EXISTS transporter_bills (
  id SERIAL PRIMARY KEY,
  transporter TEXT NOT NULL,
  bill_no TEXT NOT NULL,
  bill_date DATE NULL,
  total_rs NUMERIC(14,2) NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',              -- OPEN | MATCHED | VARIANCE | PASSED
  file_key TEXT NULL,
  remarks TEXT NULL,
  passed_by_name TEXT NULL,
  passed_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS transporter_bills_no_key ON transporter_bills (transporter, bill_no);

CREATE TABLE IF NOT EXISTS transporter_bill_lines (
  id SERIAL PRIMARY KEY,
  bill_id INT NOT NULL,
  sl_no INT NOT NULL DEFAULT 1,
  lr_no TEXT NULL,
  vehicle_no TEXT NULL,
  trip_date DATE NULL,
  amount_rs NUMERIC(14,2) NOT NULL DEFAULT 0,
  detention_rs NUMERIC(14,2) NOT NULL DEFAULT 0,
  vehicle_indent_id INT NULL,
  expected_rs NUMERIC(14,2) NULL,
  variance_rs NUMERIC(14,2) NULL,
  match_status TEXT NOT NULL DEFAULT 'NO_TRIP',     -- MATCHED | VARIANCE | NO_TRIP | DUPLICATE | NOT_APPROVED
  match_note TEXT NULL,
  accepted BOOLEAN NOT NULL DEFAULT FALSE,
  accepted_by_name TEXT NULL,
  accept_note TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS transporter_bill_lines_bill_idx ON transporter_bill_lines (bill_id);
CREATE INDEX IF NOT EXISTS transporter_bill_lines_indent_idx ON transporter_bill_lines (vehicle_indent_id);

INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('DETENTION_FREE_HOURS', '24', 'Detention: free hours at our gate (gate arrival to gate out)', 'Logistics', TRUE),
  ('DETENTION_RATE_PER_DAY', '0', 'Detention: Rs per started day beyond the free hours (0 = not charged)', 'Logistics', TRUE),
  ('LONG_HAUL_MIN_DAYS', '2', 'Daily location / ETA update only for hauls of at least (days dispatch to ETA)', 'Logistics', FALSE),
  ('DELAY_ALERT_DAYS', '1', 'Delay alert when a dispatch is late by at least (days, ETA slipped or passed)', 'Logistics', FALSE),
  ('TRANSPORTER_BILL_TOL_PCT', '1', 'Transporter bill vs approved trip freight: tolerance %', 'Logistics', FALSE),
  ('TRANSPORTER_BILL_TOL_RS', '100', 'Transporter bill vs approved trip freight: tolerance Rs (the higher of % and Rs applies)', 'Logistics', FALSE)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- WP12 lead intake
CREATE TABLE IF NOT EXISTS lead_sources (
  code TEXT PRIMARY KEY,                            -- INDIAMART | TRADEINDIA | WEBSITE
  label TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  first_pull_hours INT NOT NULL DEFAULT 24,
  max_window_hours INT NOT NULL DEFAULT 168,
  auto_enquiry BOOLEAN NOT NULL DEFAULT TRUE,       -- lead becomes an enquiry_intakes BACKLOG row
  last_pulled_at TIMESTAMPTZ(6) NULL,
  last_until TIMESTAMPTZ(6) NULL,
  last_status TEXT NULL,
  last_error TEXT NULL,
  last_count INT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO lead_sources (code, label, enabled, first_pull_hours, max_window_hours) VALUES
  ('INDIAMART', 'IndiaMART (Lead Manager Pull API)', FALSE, 24, 168),
  ('TRADEINDIA', 'TradeIndia (My Inquiry API)', FALSE, 24, 168),
  ('WEBSITE', 'Website enquiry form (webhook)', FALSE, 0, 0)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS lead_intakes (
  id SERIAL PRIMARY KEY,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  received_at TIMESTAMPTZ(6) NULL,
  sender_name TEXT NULL,
  company TEXT NULL,
  mobile TEXT NULL,
  email TEXT NULL,
  city TEXT NULL,
  state TEXT NULL,
  product TEXT NULL,
  qty_text TEXT NULL,
  message TEXT NULL,
  utm_source TEXT NULL,
  utm_campaign TEXT NULL,
  social_post_id INT NULL,
  contact_key TEXT NULL,
  raw JSONB NULL,
  status TEXT NOT NULL DEFAULT 'NEW',               -- NEW | ENQUIRY | DUPLICATE | IGNORED
  enquiry_intake_id INT NULL,
  duplicate_of_id INT NULL,
  handled_by_name TEXT NULL,
  note TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lead_intakes_source_ext_key ON lead_intakes (source, external_id);
CREATE INDEX IF NOT EXISTS lead_intakes_contact_idx ON lead_intakes (contact_key);
CREATE INDEX IF NOT EXISTS lead_intakes_received_idx ON lead_intakes (received_at);

-- Social publishing: per-platform settings + attempt log (publishing itself stays stubbed).
CREATE TABLE IF NOT EXISTS social_channels (
  platform TEXT PRIMARY KEY,                        -- LINKEDIN | GBP | WHATSAPP | FACEBOOK | INSTAGRAM | YOUTUBE
  label TEXT NOT NULL,
  phase INT NOT NULL DEFAULT 1,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  account_ref TEXT NULL,                            -- page / organisation URN, GBP location id, WA phone id (not a secret)
  token_env TEXT NULL,                              -- NAME of the env variable holding the token (never the token)
  admin_name TEXT NULL,
  daily_limit INT NOT NULL DEFAULT 2,
  notes TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO social_channels (platform, label, phase, token_env, notes) VALUES
  ('LINKEDIN', 'LinkedIn company page', 1, 'LINKEDIN_ACCESS_TOKEN', 'Community Management API, w_organization_social; account_ref = urn:li:organization:<id>'),
  ('GBP', 'Google Business Profile', 1, 'GBP_ACCESS_TOKEN', 'Business Profile API localPosts; account_ref = accounts/<a>/locations/<l>'),
  ('WHATSAPP', 'WhatsApp Business (Cloud API)', 1, 'WHATSAPP_BUSINESS_TOKEN', 'Approved template broadcast; account_ref = phone number id'),
  ('FACEBOOK', 'Facebook page', 2, 'META_PAGE_TOKEN', 'Phase 2'),
  ('INSTAGRAM', 'Instagram', 2, 'META_PAGE_TOKEN', 'Phase 2'),
  ('YOUTUBE', 'YouTube', 2, 'YOUTUBE_TOKEN', 'Phase 2')
ON CONFLICT (platform) DO NOTHING;

CREATE TABLE IF NOT EXISTS social_publish_attempts (
  id SERIAL PRIMARY KEY,
  post_id INT NOT NULL,
  platform TEXT NOT NULL,
  status TEXT NOT NULL,                             -- DISABLED | NOT_CONFIGURED | NOT_BUILT
  result TEXT NULL,
  external_id TEXT NULL,
  by_name TEXT NULL,
  attempted_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS social_publish_attempts_post_idx ON social_publish_attempts (post_id);

-- Scheduler: lead pull registered DISABLED (switch on in /admin/scheduler once a key is set).
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('lead-pull', 'Lead pull (IndiaMART / TradeIndia)', 'SCHEDULED', '*/30 * * * *', FALSE, 'Pulls new leads from each enabled source whose API key is set; new leads become Enquiries (BACKLOG) tagged by source.', 'App (no outbound messages)', 230)
ON CONFLICT (job_key) DO NOTHING;

-- Dispatch tracking job now also mails internal delay alerts (behind its own auto_send, default OFF) to the cockpit digest recipients.
UPDATE scheduled_jobs SET mail_to = (SELECT c.mail_to FROM scheduled_jobs c WHERE c.job_key = 'cockpit-digest'), delivery = 'Consignee mails queued only when TRACKING_MAIL_AUTO_SEND = true; delay alerts mailed when auto-send is ON (default OFF)'
  WHERE job_key = 'dispatch-tracking' AND mail_to IS NULL;
