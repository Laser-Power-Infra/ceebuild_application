-- Admin panel (spec 7C / 7D, Puja 01-12 / 02-12-2026): admin index, users usage report + auto logout,
-- digital assets & access vault, integrations, company profile, people master, vendor approval,
-- users / roles (admin-exempt flag, 2-step), asset register and capex. Additive only.

-- ---------- users: admin-exempt flag (no auto logout) and same-day exit
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin_exempt BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS exited_at TIMESTAMPTZ(6) NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS exit_reason TEXT NULL;

-- 2-step (TOTP) per user; the secret is AES-256-GCM encrypted with VAULT_KEY.
CREATE TABLE IF NOT EXISTS user_security (
  user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  totp_secret_enc TEXT NULL,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  totp_enabled_at TIMESTAMPTZ(6) NULL,
  two_step_required BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- ---------- admin settings (key / value; "pending" = waiting for management input)
CREATE TABLE IF NOT EXISTS admin_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  label TEXT NULL,
  pending BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO admin_settings (key, value, label, pending) VALUES
  ('IDLE_LOGOUT_MIN', '30', 'Auto logout after N minutes without activity (non-admin users)', FALSE),
  ('IDLE_WARN_MIN', '25', 'Warning shown after N minutes without activity', FALSE),
  ('USAGE_IDLE_AFTER_MIN', '2', 'Usage report: a minute counts as idle after N minutes without input', FALSE),
  ('USAGE_HEARTBEAT_SEC', '60', 'Usage beacon interval (seconds)', FALSE),
  ('WORKING_DAYS', '1,2,3,4,5,6', 'Working days (1 = Monday ... 7 = Sunday) for the "no login on a working day" flag', FALSE),
  ('VAULT_OWNER_EMAILS', 'puja.agarwal@laserpowerinfra.com', 'Who may open the digital assets & access vault and reveal passwords (comma separated emails)', FALSE),
  ('TWO_STEP_ENFORCED', 'false', '2-step login required for admin users and the accountant (true / false)', TRUE),
  ('ASSET_VALUE_THRESHOLD_RS', '', 'Tools / items above this value go into the asset register (Rs) – pending from Puja', TRUE),
  ('ASSET_REPAIR_REPLACE_PCT', '50', 'Flag "repair or replace" when 12-month maintenance cost exceeds this % of the asset cost', TRUE),
  ('ASSET_BREAKDOWN_HOURS_FLAG', '48', 'Flag "repair or replace" when breakdown hours in 12 months exceed this', TRUE),
  ('ASSET_VERIFY_INTERVAL_DAYS', '365', 'Physical verification interval (days)', FALSE),
  ('CAPEX_APPROVER1_EMAIL', 'puja.agarwal@laserpowerinfra.com', 'Capex approver 1 (Puja)', FALSE),
  ('CAPEX_APPROVER2_EMAIL', '', 'Capex approver 2 (Deepakji) – login email pending', TRUE),
  ('DISPOSAL_APPROVER_EMAILS', 'puja.agarwal@laserpowerinfra.com', 'Asset disposal approvers (comma separated emails)', FALSE),
  ('VENDOR_REQUIRED_DOCS', 'GST,PAN', 'Statutory documents a vendor needs before approval (GST, PAN, UDYAM, LABOUR_LICENCE, PF, ESI, INSURANCE, ...)', TRUE)
ON CONFLICT (key) DO NOTHING;

-- ---------- admin-exempt people (Puja 01-12: Puja, Minmoy, Deepak Goel, Devesh Goel, Rakhi ma'am, other Goel family; NOT Amit Goel)
CREATE TABLE IF NOT EXISTS admin_exempt_people (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  match_hint TEXT NULL,
  user_id INT NULL REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  remarks TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO admin_exempt_people (name, match_hint, remarks) VALUES
  ('Puja Agarwal', 'puja.agarwal@laserpowerinfra.com', 'GM'),
  ('Minmoy Dholey', 'minmoy.dholey@laserpowerinfra.com', 'System admin'),
  ('Deepak Goel', '%deepak%goel%', 'Login email pending'),
  ('Devesh Goel (DVG)', '%devesh%', 'Login email pending'),
  ('Rakhi ma''am', '%rakhi%', 'Login email pending'),
  ('Other Goel family members', NULL, 'Names and login emails pending from Puja')
ON CONFLICT (name) DO NOTHING;

UPDATE users u SET is_admin_exempt = TRUE
WHERE u.is_admin_exempt = FALSE
  AND u.name NOT ILIKE '%amit%'
  AND (lower(coalesce(u.email, u.username)) IN ('puja.agarwal@laserpowerinfra.com', 'minmoy.dholey@laserpowerinfra.com')
       OR u.name ILIKE '%puja%agarwal%' OR u.name ILIKE '%minmoy%'
       OR u.name ILIKE '%deepak%goel%' OR u.name ILIKE '%devesh%' OR u.name ILIKE '%rakhi%');

UPDATE admin_exempt_people p SET user_id = u.id, status = 'LINKED'
FROM users u
WHERE p.user_id IS NULL AND p.match_hint IS NOT NULL AND u.name NOT ILIKE '%amit%'
  AND (lower(coalesce(u.email, u.username)) = lower(p.match_hint) OR u.name ILIKE p.match_hint);

-- ---------- usage: logins, page views, heartbeats (active / idle seconds), auto logouts
CREATE TABLE IF NOT EXISTS user_activity (
  id BIGSERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- LOGIN | PAGE | HEARTBEAT | IDLE_LOGOUT | LOGOUT
  kind TEXT NOT NULL,
  path TEXT NULL,
  active_sec INT NOT NULL DEFAULT 0,
  idle_sec INT NOT NULL DEFAULT 0,
  device TEXT NULL,
  ip TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_activity_user_idx ON user_activity(user_id, created_at);
CREATE INDEX IF NOT EXISTS user_activity_created_idx ON user_activity(created_at);

-- ---------- simple task list (assigned vs closed in the usage report; exit "change password" reminders)
CREATE TABLE IF NOT EXISTS admin_tasks (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  details TEXT NULL,
  assigned_to_user_id INT NULL REFERENCES users(id) ON DELETE SET NULL,
  assigned_to_name TEXT NULL,
  due_date DATE NULL,
  -- OPEN | CLOSED | CANCELLED
  status TEXT NOT NULL DEFAULT 'OPEN',
  source TEXT NULL,
  ref_table TEXT NULL,
  ref_id INT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ(6) NULL,
  closed_by_name TEXT NULL
);
CREATE INDEX IF NOT EXISTS admin_tasks_assignee_idx ON admin_tasks(assigned_to_user_id, status);

-- ---------- company profile (single row)
CREATE TABLE IF NOT EXISTS company_profile (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  legal_name TEXT NULL,
  trade_name TEXT NULL,
  gstin TEXT NULL,
  pan TEXT NULL,
  cin TEXT NULL,
  udyam TEXT NULL,
  iec TEXT NULL,
  reg_address TEXT NULL,
  factory_address TEXT NULL,
  phone TEXT NULL,
  email TEXT NULL,
  website TEXT NULL,
  remarks TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO company_profile (id, trade_name, email) VALUES (1, 'Ceebuild', 'info@ceebuildcompany.com') ON CONFLICT (id) DO NOTHING;

-- ---------- people / employee master
CREATE TABLE IF NOT EXISTS people (
  id SERIAL PRIMARY KEY,
  emp_code TEXT NULL UNIQUE,
  name TEXT NOT NULL,
  designation TEXT NULL,
  department TEXT NULL,
  mobile TEXT NULL,
  email TEXT NULL,
  join_date DATE NULL,
  exit_date DATE NULL,
  -- ACTIVE | EXITED
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  user_id INT NULL REFERENCES users(id) ON DELETE SET NULL,
  reports_to_id INT NULL REFERENCES people(id) ON DELETE SET NULL,
  remarks TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- ---------- vendor approval ("no PO without approval")
CREATE TABLE IF NOT EXISTS vendor_approvals (
  id SERIAL PRIMARY KEY,
  party_id INT NOT NULL UNIQUE REFERENCES party_master(id) ON DELETE CASCADE,
  -- PENDING | APPROVED | REJECTED | SUSPENDED
  status TEXT NOT NULL DEFAULT 'PENDING',
  valid_till DATE NULL,
  decided_by_name TEXT NULL,
  decided_at TIMESTAMPTZ(6) NULL,
  remarks TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- ---------- digital assets & access (Puja only); password only in password_enc (AES-256-GCM, VAULT_KEY)
CREATE TABLE IF NOT EXISTS digital_assets (
  id SERIAL PRIMARY KEY,
  -- WEBSITE | DOMAIN | HOSTING | DNS | EMAIL_DOMAIN | APP_LINK | SOCIAL | B2B | PORTAL | API_KEY | OTHER
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  link TEXT NULL,
  login_id TEXT NULL,
  account_owner TEXT NULL,
  owner_person_id INT NULL REFERENCES people(id) ON DELETE SET NULL,
  admins TEXT NULL,
  admin_person_ids INT[] NOT NULL DEFAULT '{}',
  twofa_phone TEXT NULL,
  twofa_email TEXT NULL,
  recovery_info TEXT NULL,
  registrar TEXT NULL,
  hosting TEXT NULL,
  dns_provider TEXT NULL,
  expiry_date DATE NULL,
  renewal_date DATE NULL,
  renewal_cost_rs DECIMAL(14,2) NULL,
  auto_renew BOOLEAN NOT NULL DEFAULT FALSE,
  password_enc TEXT NULL,
  password_set_at TIMESTAMPTZ(6) NULL,
  password_change_due BOOLEAN NOT NULL DEFAULT FALSE,
  remarks TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS vault_reveal_log (
  id SERIAL PRIMARY KEY,
  asset_id INT NOT NULL REFERENCES digital_assets(id) ON DELETE CASCADE,
  user_id INT NULL,
  user_name TEXT NULL,
  ip TEXT NULL,
  revealed_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vault_reveal_log_asset_idx ON vault_reveal_log(asset_id, revealed_at);

-- ---------- integrations (API keys encrypted, monthly cap)
CREATE TABLE IF NOT EXISTS integration_keys (
  id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  key_enc TEXT NULL,
  key_last4 TEXT NULL,
  monthly_cap_rs DECIMAL(14,2) NULL,
  alert_pct DECIMAL(5,2) NOT NULL DEFAULT 80,
  spend_month TEXT NULL,
  spend_month_rs DECIMAL(14,2) NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT FALSE,
  remarks TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO integration_keys (provider, label, remarks) VALUES
  ('CLAUDE', 'Claude API (Ask Ceebuild, admin AI mode)', 'Key pending (Minmoy); company monthly cap, 80 % alert to Puja'),
  ('OPENAI', 'OpenAI image API (posters)', 'Ceebuild''s own key pending (Minmoy)'),
  ('WHATSAPP', 'WhatsApp Business Cloud API', 'Business number pending')
ON CONFLICT (provider) DO NOTHING;

-- ---------- asset register (linked to machine master) and capex
CREATE TABLE IF NOT EXISTS fixed_assets (
  id SERIAL PRIMARY KEY,
  asset_tag TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  -- PLANT | LAB_INSTRUMENT | TOOL | VEHICLE | DG | COMPRESSOR | CRANE | WEIGHING_SCALE | IT | BUILDING | OTHER
  category TEXT NOT NULL,
  machine_id INT NULL REFERENCES machines(id) ON DELETE SET NULL,
  instrument_id INT NULL REFERENCES qa_instruments(id) ON DELETE SET NULL,
  location TEXT NULL,
  make TEXT NULL,
  model TEXT NULL,
  serial_no TEXT NULL,
  vendor_party_id INT NULL REFERENCES party_master(id) ON DELETE SET NULL,
  invoice_no TEXT NULL,
  invoice_date DATE NULL,
  invoice_file_key TEXT NULL,
  cost_rs DECIMAL(16,2) NULL,
  tally_fa_ref TEXT NULL,
  insurance_ref TEXT NULL,
  commissioned_on DATE NULL,
  capex_proposal_id INT NULL,
  -- ACTIVE | UNDER_REPAIR | DISPOSAL_PENDING | DISPOSED
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  remarks TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fixed_assets_machine_idx ON fixed_assets(machine_id);

CREATE TABLE IF NOT EXISTS asset_verifications (
  id SERIAL PRIMARY KEY,
  asset_id INT NOT NULL REFERENCES fixed_assets(id) ON DELETE CASCADE,
  verified_on DATE NOT NULL,
  found BOOLEAN NOT NULL DEFAULT TRUE,
  condition TEXT NULL,
  photo_key TEXT NULL,
  remarks TEXT NULL,
  verified_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS asset_verifications_asset_idx ON asset_verifications(asset_id, verified_on);

CREATE TABLE IF NOT EXISTS asset_cost_entries (
  id SERIAL PRIMARY KEY,
  asset_id INT NOT NULL REFERENCES fixed_assets(id) ON DELETE CASCADE,
  entry_date DATE NOT NULL,
  -- PM | REPAIR | SPARES | OTHER
  kind TEXT NOT NULL,
  amount_rs DECIMAL(14,2) NOT NULL,
  remarks TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS asset_cost_entries_asset_idx ON asset_cost_entries(asset_id, entry_date);

CREATE TABLE IF NOT EXISTS asset_disposals (
  id SERIAL PRIMARY KEY,
  asset_id INT NOT NULL REFERENCES fixed_assets(id) ON DELETE CASCADE,
  -- SALE | SCRAP | TRANSFER | WRITE_OFF
  method TEXT NOT NULL,
  reason TEXT NOT NULL,
  expected_value_rs DECIMAL(14,2) NULL,
  -- PENDING | APPROVED | REJECTED
  status TEXT NOT NULL DEFAULT 'PENDING',
  requested_by_name TEXT NULL,
  requested_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  decided_by_name TEXT NULL,
  decided_at TIMESTAMPTZ(6) NULL,
  decision_remark TEXT NULL
);

CREATE TABLE IF NOT EXISTS capex_budgets (
  id SERIAL PRIMARY KEY,
  fy TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'ALL',
  amount_rs DECIMAL(16,2) NOT NULL,
  remarks TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE (fy, category)
);

CREATE TABLE IF NOT EXISTS capex_proposals (
  id SERIAL PRIMARY KEY,
  proposal_no TEXT NOT NULL UNIQUE,
  fy TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'PLANT',
  need_evidence TEXT NULL,
  -- [{vendor, amountRs, note}]
  quotes JSONB NOT NULL DEFAULT '[]'::jsonb,
  amount_rs DECIMAL(16,2) NOT NULL,
  output_gain TEXT NULL,
  annual_benefit_rs DECIMAL(16,2) NULL,
  payback_months DECIMAL(8,2) NULL,
  -- DRAFT | PENDING | APPROVED | REJECTED | COMMISSIONED | WITHDRAWN
  status TEXT NOT NULL DEFAULT 'DRAFT',
  approver1_decision TEXT NULL,
  approver1_name TEXT NULL,
  approver1_at TIMESTAMPTZ(6) NULL,
  approver2_decision TEXT NULL,
  approver2_name TEXT NULL,
  approver2_at TIMESTAMPTZ(6) NULL,
  decision_remark TEXT NULL,
  asset_id INT NULL REFERENCES fixed_assets(id) ON DELETE SET NULL,
  commissioned_on DATE NULL,
  review_6m_actual TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
