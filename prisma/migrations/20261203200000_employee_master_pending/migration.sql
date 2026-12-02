-- Employee master fields + exit reassignment (WP3) and pending inputs linked settings + Puja's starting lines (WP10).
-- Puja 01-12-2026 (Pending inputs mail; UI templates rev 1 pending_inputs_by_owner); design reference §3 / 7B people master.
-- Additive only. Existing tables extended: people, pending_inputs (nullable / defaulted columns).

-- ---------------------------------------------------------------- people (employee master)
ALTER TABLE people ADD COLUMN IF NOT EXISTS photo_key               TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS location                TEXT;
-- PERMANENT | CONTRACT | TRAINEE | CONSULTANT | GROUP_STAFF
ALTER TABLE people ADD COLUMN IF NOT EXISTS employment_type         TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS backup_person_id        INT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS whatsapp                TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS language                TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS emergency_contact_name  TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS emergency_contact_phone TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS shift                   TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS weekly_off              TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS skills                  TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE people ADD COLUMN IF NOT EXISTS machines_trained        TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE people ADD COLUMN IF NOT EXISTS checks_can_sign         TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE people ADD COLUMN IF NOT EXISTS approval_limit_rs       NUMERIC(16, 2);
ALTER TABLE people ADD COLUMN IF NOT EXISTS confirmation_date       DATE;
ALTER TABLE people ADD COLUMN IF NOT EXISTS exit_reason             TEXT;
-- Satya maintains, Puja approves new people / role changes: APPROVED | PENDING
ALTER TABLE people ADD COLUMN IF NOT EXISTS approval_status         TEXT NOT NULL DEFAULT 'APPROVED';
ALTER TABLE people ADD COLUMN IF NOT EXISTS pending_changes         JSONB;
ALTER TABLE people ADD COLUMN IF NOT EXISTS requested_by_name       TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS approved_by_name        TEXT;
ALTER TABLE people ADD COLUMN IF NOT EXISTS approved_at             TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS people_approval_status_idx ON people (approval_status);

-- ---------------------------------------------------------------- pending inputs: linked setting
-- setting_key = '<target>' or '<target>.<field>' (whitelist in src/lib/controls/linkedSetting.ts).
ALTER TABLE pending_inputs ADD COLUMN IF NOT EXISTS setting_key     TEXT;
ALTER TABLE pending_inputs ADD COLUMN IF NOT EXISTS applied_value   TEXT;
ALTER TABLE pending_inputs ADD COLUMN IF NOT EXISTS applied_at      TIMESTAMPTZ;
ALTER TABLE pending_inputs ADD COLUMN IF NOT EXISTS applied_by_name TEXT;

-- New admin setting a line writes to (who keeps HR records).
INSERT INTO admin_settings (key, value, label, pending) VALUES
  ('HR_RECORDS_OWNER', '', 'Who keeps the HR records (employee master, restricted HR folder) – pending from Puja', TRUE)
ON CONFLICT (key) DO NOTHING;

-- Puja's starting lines (mail 01-12-2026 17:59, "Pending inputs page"): type in category, "needed for" in spec_ref.
INSERT INTO pending_inputs (line_no, title, detail, spec_ref, category, owner_name, due_date, setting_key) VALUES
  (101, 'Kalyan – WhatsApp no. and role', 'Answer as lines "whatsapp: 9xxxxxxxxx" and "designation: ...".', 'Hourly entry trigger, employee master', 'Details', 'Satya Nayak', DATE '2026-12-04', 'person:Kalyan'),
  (102, 'Shift timing, night shift, weekly off', 'Answer as lines "shift_start_hour: 8", "shift_end_hour: 20", "off_weekdays: 0" (0 = Sunday); night shift in the comment.', 'Triggers, job cards, capacity', 'Details', 'Satya Nayak', DATE '2026-12-03', 'factory_settings'),
  (103, 'Maintenance person – name and number', 'Name and mobile of the maintenance person.', 'Daily maintenance job card', 'Details', 'Satya Nayak', DATE '2026-12-03', 'factory_settings.maintenance_person'),
  (104, 'Wasim – number; threading rate per piece', 'Answer "whatsapp: ..."; the threading rate goes on the job-work card / rate contract.', 'Job-work card, bill match', 'Details', 'Puja Agarwal', DATE '2026-12-03', 'person:Wasim'),
  (105, 'Ceebuild GSTIN, PAN, CIN, Udyam, registered office, signatories', 'Answer as lines "gstin: ...", "pan: ...", "cin: ...", "udyam: ...", "reg_address: ..."; signatories in the comment.', 'Company profile, all prints', 'Details', 'Accounts person', DATE '2026-12-05', 'company_profile'),
  (106, 'Who keeps HR records', NULL, 'Employee master', 'Details', 'Puja Agarwal', DATE '2026-12-03', 'admin_settings:HR_RECORDS_OWNER'),
  (107, 'Rakhi ma''am WhatsApp number', NULL, 'Weekly scrap / finance note', 'Details', 'Minmoy', DATE '2026-12-03', 'stores_settings.md_whatsapp'),
  (108, 'Amit Goelji email address', NULL, 'Tally procedure proposal', 'Details', 'Puja Agarwal', DATE '2026-12-02', 'person:Amit Goel.email'),
  (109, 'Dimension-check sign-off (interim: Kalyan records, Satya countersigns)', NULL, 'ITR / ITC signatures', 'Decision', 'Puja Agarwal', DATE '2026-12-02', NULL),
  (110, 'LCC – keep NABL stripping and Preece tests (interim: keep)', NULL, 'LCC QAP / NABL list', 'Decision', 'Puja Agarwal', DATE '2026-12-02', NULL),
  (111, 'Sinha – billing weight basis, turnaround days, zinc loss %', NULL, 'Galvanising bill match, zinc norm', 'Decision', 'Purchase executive', DATE '2026-12-04', NULL),
  (112, 'Stock valuation – RM rate only or with processing cost', NULL, 'Summary page value', 'Decision', 'Puja Agarwal', DATE '2026-12-03', NULL),
  (113, 'Opening cost per order – app only or Tally journal too', NULL, 'Accounts mapping', 'Decision', 'Puja Agarwal', DATE '2026-12-05', NULL),
  (114, 'Internal Drive folders – keep anyone-with-link editor', NULL, 'Drive sharing', 'Decision', 'Puja Agarwal', DATE '2026-12-02', NULL),
  (115, 'Add checks: trial assembly, pre-galvanising cleanliness, white-rust storage', NULL, 'QAP / internal checks', 'Decision', 'Puja Agarwal', DATE '2026-12-05', NULL),
  (116, 'Optional: Bluetooth coating gauge, spectrometer, Rakhi ma''am finance summary', NULL, 'Lab / notifications', 'Decision', 'Puja Agarwal', DATE '2026-12-10', NULL),
  (117, 'Order review for open orders (Lanarsy, LCC, AKS, KESCo, Assam, Sasaram)', NULL, 'Order settings lock', 'Action', 'Puja Agarwal', DATE '2026-12-05', NULL),
  (118, 'Order priority 1–5 in master plan', NULL, 'Card planning sequence', 'Action', 'Puja Agarwal', DATE '2026-12-03', NULL),
  (119, 'Physical stock take date', NULL, 'Backward traceability', 'Action', 'Satya Nayak', DATE '2026-12-05', NULL),
  (120, 'Tally proposal – discussion with Amit Goelji', NULL, 'Tally cost centres', 'Action', 'Puja Agarwal', DATE '2026-12-03', NULL),
  (121, 'Lanarsy LC – extension, BOE status, fund date', 'Arghya / Chandan.', 'LC register, cash view', 'Awaited', 'Arghya Sinha', DATE '2026-12-02', NULL),
  (122, '25 mm plate availability (LCC)', NULL, 'LCC indent, delivery forecast', 'Awaited', 'Wasim (GMD)', DATE '2026-12-03', NULL),
  (123, 'Lab basics checklist', NULL, 'Lab & instruments master', 'Awaited', 'Satya Nayak', DATE '2026-12-04', NULL),
  (124, 'Contractor details and rates', NULL, 'Contractor master, billing', 'Awaited', 'Satya Nayak', DATE '2026-12-05', NULL),
  (125, 'Signed and stamped QAP Rev 3', NULL, 'LCC documents', 'Awaited', 'Arpan', DATE '2026-12-04', NULL),
  (126, 'Build sequence and dates for all Ceebuild app parts', NULL, 'Rollout plan', 'Awaited', 'Minmoy', DATE '2026-12-03', NULL),
  -- UI templates rev 1 pending_inputs_by_owner: items not already a line above or in 1–26
  (127, 'Company Claude API key + monthly cap', 'Stored server-side under Integrations; monthly cap in the AI guard.', 'UI templates – pending inputs by owner (Puja)', 'Details', 'Puja Agarwal', NULL, NULL),
  (128, 'LCC: QAP Rev 3 and assembly drawing approval', NULL, 'UI templates – pending inputs by owner (Others)', 'Awaited', 'LCC', NULL, NULL)
ON CONFLICT (line_no) DO NOTHING;

-- pending_inputs_by_owner for the 7D management lines (1–26): owner only where none is set yet, and the
-- linked setting where one exists. Fills NULLs only, never overwrites what Puja set on the page.
UPDATE pending_inputs SET owner_name = 'Puja Agarwal' WHERE owner_name IS NULL AND line_no IN (1, 7, 13, 14, 15, 17, 18, 19, 20, 21, 22, 23, 25);
UPDATE pending_inputs SET owner_name = 'Management' WHERE owner_name IS NULL AND line_no IN (3, 4, 6, 11, 12);
UPDATE pending_inputs SET setting_key = 'admin_settings:ASSET_VALUE_THRESHOLD_RS' WHERE setting_key IS NULL AND line_no = 15;
UPDATE pending_inputs SET setting_key = 'growth_settings' WHERE setting_key IS NULL AND line_no = 21;
