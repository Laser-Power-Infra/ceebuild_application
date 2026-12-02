-- Management controls (spec 7D, 02-12-2026): approval matrix + single approval queue (delegation of
-- authority), WhatsApp approval links, escalation, "Puja away"; pending inputs page; audit trail &
-- protection (record locks, unlock requests, maker-checker, sync-failure alerts); leakage / variance
-- flags with tolerances and monthly cycle count; manual follow-up items by category.
-- Additive only. Defaults are seeded with ON CONFLICT DO NOTHING; values still pending from
-- management are marked in pending_input / confirmed = false.

-- ---------------------------------------------------------------- approval matrix
CREATE TABLE IF NOT EXISTS approval_matrix (
  id               SERIAL PRIMARY KEY,
  seed_key         TEXT UNIQUE,
  approval_type    TEXT NOT NULL,
  label            TEXT NOT NULL,
  -- Highest value (Rs) this row may approve; NULL = no limit (top tier).
  value_limit      NUMERIC(16, 2),
  approver_name    TEXT,
  approver_user_id INT,
  approver_phone   TEXT,
  backup_name      TEXT,
  backup_user_id   INT,
  backup_phone     TEXT,
  escalation_hours INT NOT NULL DEFAULT 24,
  -- Text shown while a value is pending from management (NULL = confirmed).
  pending_input    TEXT,
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  sort             INT NOT NULL DEFAULT 0,
  updated_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS approval_matrix_type_idx ON approval_matrix (approval_type, active);

INSERT INTO approval_matrix (seed_key, approval_type, label, value_limit, approver_name, backup_name, escalation_hours, pending_input, active, sort) VALUES
  ('APPROVAL_REQUEST', 'APPROVAL_REQUEST', 'Production approval requests (lot, re-plan, cancel, settings)', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 10),
  ('MANUAL_PRICE', 'MANUAL_PRICE', 'Manual (typed) price on an offer line', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 20),
  ('BOM_CHECK', 'BOM_CHECK', 'BOM check "Pending – Puja"', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 30),
  ('OFFER_HELD', 'OFFER_HELD', 'Offer held for approval', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 40),
  ('PO_PURCHASE_EXEC', 'PO', 'Purchase order – purchase executive', NULL, 'Purchase executive', 'Puja Agarwal', 24, 'Rs limit for the purchase executive pending from Puja', FALSE, 50),
  ('PO_SATYA', 'PO', 'Purchase order – Satya (shop consumables / job work)', NULL, 'Satya Nayak', 'Puja Agarwal', 24, 'Rs limit for Satya pending from Puja', FALSE, 51),
  ('PO_TOP', 'PO', 'Purchase order – above the delegated limits', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 52),
  ('PAYMENT_PLAN', 'PAYMENT_PLAN', 'Weekly payment plan', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 60),
  ('CREDIT_OVER_LIMIT', 'CREDIT_OVER_LIMIT', 'Order acceptance / dispatch over client credit limit', NULL, 'Puja Agarwal', 'Deepakji', 24, NULL, TRUE, 70),
  ('REASSIGNMENT', 'REASSIGNMENT', 'Task / order reassignment', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 80),
  ('SOCIAL_POST', 'SOCIAL_POST', 'Social media posts and posters', NULL, 'Puja Agarwal', 'Devesh Goel', 24, NULL, TRUE, 90),
  ('CAPEX', 'CAPEX', 'Capex proposal', NULL, 'Puja Agarwal', 'Deepakji', 48, 'Puja + Deepakji approval vs capex budget – confirm', TRUE, 100),
  ('UNLOCK', 'UNLOCK', 'Unlock an approved (locked) record', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 110),
  ('MAKER_CHECKER', 'MAKER_CHECKER', 'Maker-checker: rates, vendor bank / GST, payment plan, credit limits, price overrides', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 120),
  ('LEAKAGE_ESCALATION', 'LEAKAGE_ESCALATION', 'Leakage flag escalated by Puja', NULL, 'Deepakji', 'Devesh Goel', 48, 'Escalation owner to confirm', TRUE, 130)
ON CONFLICT (seed_key) DO NOTHING;

-- One row: "Puja away", escalation, links, reminders, control defaults. Outbound WhatsApp switches default OFF.
CREATE TABLE IF NOT EXISTS approval_settings (
  id                          INT PRIMARY KEY DEFAULT 1,
  puja_away                   BOOLEAN NOT NULL DEFAULT FALSE,
  away_from                   DATE,
  away_to                     DATE,
  away_delegate_name          TEXT DEFAULT 'Deepakji',
  away_delegate_user_id       INT,
  away_delegate_phone         TEXT,
  away_note                   TEXT,
  escalation_whatsapp_on      BOOLEAN NOT NULL DEFAULT FALSE,
  token_ttl_hours             INT NOT NULL DEFAULT 72,
  po_split_window_days        INT NOT NULL DEFAULT 7,
  backdate_flag_days          INT NOT NULL DEFAULT 2,
  leakage_reason_wd           INT NOT NULL DEFAULT 2,
  pending_input_reminder_days INT NOT NULL DEFAULT 3,
  pending_input_whatsapp_on   BOOLEAN NOT NULL DEFAULT FALSE,
  sync_alert_whatsapp_on      BOOLEAN NOT NULL DEFAULT FALSE,
  sync_alert_phones           TEXT,
  updated_by_name             TEXT,
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO approval_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Approvals registered by other modules (PO, payment plan, reassignment, credit, social posts, ...).
CREATE TABLE IF NOT EXISTS approval_queue_items (
  id                SERIAL PRIMARY KEY,
  source            TEXT NOT NULL,
  approval_type     TEXT NOT NULL,
  ref_table         TEXT,
  ref_id            INT,
  order_id          INT,
  party             TEXT,
  title             TEXT NOT NULL,
  detail            TEXT,
  amount            NUMERIC(16, 2),
  href              TEXT,
  status            TEXT NOT NULL DEFAULT 'PENDING',
  requested_by_id   INT,
  requested_by_name TEXT,
  requested_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by_name   TEXT,
  decided_at        TIMESTAMPTZ,
  remark            TEXT,
  result            TEXT
);
CREATE INDEX IF NOT EXISTS approval_queue_items_status_idx ON approval_queue_items (status, approval_type);

-- Escalation state of every queue item (any source), keyed by the queue key (e.g. apprreq:12).
CREATE TABLE IF NOT EXISTS approval_queue_state (
  item_key         TEXT PRIMARY KEY,
  approval_type    TEXT,
  first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  escalated_at     TIMESTAMPTZ,
  escalated_to     TEXT,
  last_notified_at TIMESTAMPTZ,
  notify_count     INT NOT NULL DEFAULT 0
);

-- Every decision / escalation / link sent (monthly approvals report).
CREATE TABLE IF NOT EXISTS approval_actions (
  id            SERIAL PRIMARY KEY,
  item_key      TEXT NOT NULL,
  source        TEXT NOT NULL,
  approval_type TEXT,
  action        TEXT NOT NULL,
  via           TEXT NOT NULL DEFAULT 'APP',
  by_user_id    INT,
  by_name       TEXT,
  remark        TEXT,
  amount        NUMERIC(16, 2),
  requested_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS approval_actions_created_idx ON approval_actions (created_at);
CREATE INDEX IF NOT EXISTS approval_actions_key_idx ON approval_actions (item_key);

-- One-tap WhatsApp approval links: only the SHA-256 of the token is stored.
CREATE TABLE IF NOT EXISTS approval_tokens (
  id            SERIAL PRIMARY KEY,
  token_hash    TEXT NOT NULL UNIQUE,
  item_key      TEXT NOT NULL,
  approver_name TEXT,
  approver_user_id INT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ,
  used_action   TEXT
);

-- ---------------------------------------------------------------- audit trail & protection
CREATE TABLE IF NOT EXISTS record_locks (
  id               SERIAL PRIMARY KEY,
  table_name       TEXT NOT NULL,
  record_id        INT NOT NULL,
  label            TEXT,
  locked           BOOLEAN NOT NULL DEFAULT TRUE,
  reason           TEXT,
  locked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_by_name   TEXT,
  unlocked_at      TIMESTAMPTZ,
  unlocked_by_name TEXT,
  unlock_request_id INT,
  CONSTRAINT record_locks_key UNIQUE (table_name, record_id)
);

CREATE TABLE IF NOT EXISTS unlock_requests (
  id                SERIAL PRIMARY KEY,
  table_name        TEXT NOT NULL,
  record_id         INT NOT NULL,
  label             TEXT,
  reason            TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'PENDING',
  requested_by_id   INT,
  requested_by_name TEXT,
  requested_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by_name   TEXT,
  decided_at        TIMESTAMPTZ,
  remark            TEXT
);
CREATE INDEX IF NOT EXISTS unlock_requests_status_idx ON unlock_requests (status);

-- Maker-checker: a change to rates, vendor bank / GST, payment plan, credit limits or price overrides
-- is proposed by one user and applied only when another user approves it.
CREATE TABLE IF NOT EXISTS maker_checker_changes (
  id           SERIAL PRIMARY KEY,
  kind         TEXT NOT NULL,
  table_name   TEXT NOT NULL,
  record_id    INT,
  label        TEXT,
  changes      JSONB NOT NULL DEFAULT '{}',
  reason       TEXT,
  amount       NUMERIC(16, 2),
  status       TEXT NOT NULL DEFAULT 'PENDING',
  maker_id     INT,
  maker_name   TEXT,
  made_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  checker_id   INT,
  checker_name TEXT,
  checked_at   TIMESTAMPTZ,
  remark       TEXT,
  result       TEXT
);
CREATE INDEX IF NOT EXISTS maker_checker_changes_status_idx ON maker_checker_changes (status, kind);

-- App / Tally / n8n sync failures reported by n8n (WhatsApp alert only when switched on).
CREATE TABLE IF NOT EXISTS sync_alerts (
  id                   SERIAL PRIMARY KEY,
  system               TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'FAILED',
  message              TEXT,
  detail               JSONB NOT NULL DEFAULT '{}',
  whatsapp_status      TEXT,
  received_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledged_by_name TEXT,
  acknowledged_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS sync_alerts_received_idx ON sync_alerts (received_at);

-- ---------------------------------------------------------------- leakage and control checks
CREATE TABLE IF NOT EXISTS leakage_tolerances (
  code             TEXT PRIMARY KEY,
  label            TEXT NOT NULL,
  threshold        NUMERIC(10, 3),
  unit             TEXT NOT NULL DEFAULT '%',
  -- OVER = actual above expected, UNDER = below, ABS = either side.
  compare          TEXT NOT NULL DEFAULT 'ABS',
  responsible_name TEXT,
  sample_size      INT,
  confirmed        BOOLEAN NOT NULL DEFAULT FALSE,
  note             TEXT,
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  sort             INT NOT NULL DEFAULT 0,
  updated_by_name  TEXT,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO leakage_tolerances (code, label, threshold, unit, compare, responsible_name, sample_size, confirmed, note, sort) VALUES
  ('RM_YIELD', 'RM yield (unexplained loss)', 1, '%', 'OVER', 'Satya Nayak', NULL, FALSE, 'Tolerance to confirm (agreed 01-12: >1%)', 10),
  ('SCRAP_WEIGHT', 'Scrap weight vs expected', 2, '%', 'ABS', 'Satya Nayak', NULL, FALSE, 'Tolerance to confirm (agreed 01-12: >2%)', 20),
  ('SCRAP_RATE', 'Scrap sale rate below market', 5, '%', 'UNDER', 'Purchase executive', NULL, FALSE, 'Tolerance to confirm (agreed 01-12: 5% below market)', 30),
  ('ZINC_VS_NORM', 'Zinc consumption vs norm (percentage points)', 0.5, 'pp', 'OVER', 'Galvanising in-charge', NULL, FALSE, 'Tolerance to confirm (agreed 01-12: >0.5%)', 40),
  ('GALV_OUT_IN', 'Galvanising out / in weight (black returned vs sent)', 1, '%', 'ABS', 'Galvanising in-charge', NULL, FALSE, 'Pending input – no figure agreed yet', 50),
  ('WEIGHBRIDGE', 'Weighbridge vs theoretical weight', 2.5, '%', 'ABS', 'Dispatch in-charge', NULL, FALSE, 'Tolerance to confirm (agreed 01-12: ±2.5%)', 60),
  ('CONTRACTOR_BILL', 'Contractor bill vs recorded quantity', 0, '%', 'OVER', 'Accounts', NULL, FALSE, 'Pending input – any excess flagged until agreed', 70),
  ('PO_RATE_VS_LAST', 'PO rate vs last / daily rate', 2, '%', 'OVER', 'Purchase executive', NULL, FALSE, 'Tolerance to confirm (agreed 01-12: >2%)', 80),
  ('FREIGHT_VS_MASTER', 'Freight vs freight master', 0, '%', 'OVER', 'Logistics', NULL, FALSE, 'Pending input – any excess flagged until agreed', 90),
  ('CONSUMABLES_PER_MT', 'Consumables per MT vs norm', 15, '%', 'OVER', 'Satya Nayak', NULL, FALSE, 'Norm pending (Satya proposes, Puja approves)', 100),
  ('DIESEL', 'Own-vehicle diesel vs norm', 10, '%', 'OVER', 'Logistics', NULL, FALSE, 'Diesel norm pending (Satya proposes, Puja approves)', 110),
  ('CYCLE_COUNT', 'Monthly cycle count (random store items)', 0, '%', 'ABS', 'Stores', 10, FALSE, '10 random items a month (agreed 01-12)', 120)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS leakage_flags (
  id               SERIAL PRIMARY KEY,
  dedupe_key       TEXT UNIQUE,
  check_code       TEXT NOT NULL,
  ref_table        TEXT,
  ref_id           INT,
  ref_label        TEXT,
  order_id         INT,
  party_name       TEXT,
  period           TEXT,
  actual           NUMERIC(16, 4),
  expected         NUMERIC(16, 4),
  variance         NUMERIC(12, 4),
  unit             TEXT,
  detail           TEXT,
  responsible_name TEXT,
  reason_due       DATE,
  reason           TEXT,
  reason_by_name   TEXT,
  reason_at        TIMESTAMPTZ,
  status           TEXT NOT NULL DEFAULT 'OPEN',
  closed_by_name   TEXT,
  closed_at        TIMESTAMPTZ,
  close_remark     TEXT,
  escalated_to     TEXT,
  source           TEXT NOT NULL DEFAULT 'ENGINE',
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS leakage_flags_status_idx ON leakage_flags (status, check_code);
CREATE INDEX IF NOT EXISTS leakage_flags_created_idx ON leakage_flags (created_at);

CREATE TABLE IF NOT EXISTS cycle_counts (
  id              SERIAL PRIMARY KEY,
  month           TEXT NOT NULL,
  stock_id        INT NOT NULL,
  section         TEXT,
  length_mm       INT,
  location        TEXT,
  system_qty      INT NOT NULL,
  counted_qty     INT,
  counted_by_name TEXT,
  counted_at      TIMESTAMPTZ,
  remark          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT cycle_counts_month_stock_key UNIQUE (month, stock_id)
);

-- ---------------------------------------------------------------- pending inputs (26 lines, 01-12 23:28)
CREATE TABLE IF NOT EXISTS pending_inputs (
  id               SERIAL PRIMARY KEY,
  line_no          INT NOT NULL UNIQUE,
  title            TEXT NOT NULL,
  detail           TEXT,
  spec_ref         TEXT,
  category         TEXT,
  owner_name       TEXT,
  owner_contact    TEXT,
  due_date         DATE,
  -- OPEN | ANSWERED | ACCEPTED | RETURNED
  status           TEXT NOT NULL DEFAULT 'OPEN',
  reminder_count   INT NOT NULL DEFAULT 0,
  last_reminder_at TIMESTAMPTZ,
  answered_at      TIMESTAMPTZ,
  decided_by_name  TEXT,
  decided_at       TIMESTAMPTZ,
  deleted_at       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pending_input_comments (
  id         SERIAL PRIMARY KEY,
  input_id   INT NOT NULL REFERENCES pending_inputs (id) ON DELETE CASCADE,
  -- COMMENT | ANSWER | ACCEPT | RETURN | REMINDER | OWNER
  kind       TEXT NOT NULL DEFAULT 'COMMENT',
  body       TEXT,
  file_key   TEXT,
  file_name  TEXT,
  by_user_id INT,
  by_name    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pending_input_comments_input_idx ON pending_input_comments (input_id, created_at);

INSERT INTO pending_inputs (line_no, title, detail, spec_ref, category, owner_name) VALUES
  (1, 'Rs approval limits for the purchase executive and Satya', 'Approval matrix (delegation of authority): value limits per approver.', '7D – Approval powers', 'Approvals', NULL),
  (2, 'Confirm backup approvers', 'Backups proposed as Deepakji (Devesh Goel for social posts / posters).', '7D – Approval powers', 'Approvals', NULL),
  (3, 'Minimum cash level to keep', '13-week cash flow: minimum cash line.', '7D – Pending inputs from management', 'Finance', NULL),
  (4, 'Budget period and approver', 'FY April–March? Approver Deepakji?', '7D – Pending inputs from management', 'Finance', NULL),
  (5, 'Client credit limits', 'App to propose limits from payment history; management confirms.', '7D – LD exposure and client credit control', 'Finance', NULL),
  (6, 'Confirm 60-day dispatch hold', 'Dues over 60 days -> dispatch held for approval (invoice still prepared).', '7D – LD exposure and client credit control', 'Finance', NULL),
  (7, 'Leakage tolerances to confirm', 'RM yield 1%, scrap 2% / rate 5%, zinc 0.5%, weighbridge 2.5%, PO rate 2%, consumables 15% (Masters & Admin > Leakage tolerances).', '7D – Leakage and control checks', 'Controls', NULL),
  (8, 'Diesel and consumable norms', 'Satya proposes, Puja approves.', '7D – Leakage and control checks', 'Controls', 'Satya Nayak'),
  (9, 'Current ownership of repository, hosting, domain, database, WhatsApp / API accounts', 'To be in company name (Minmoy admin; Puja + one family admin owners).', '7D – Audit trail and app protection', 'IT', 'Minmoy'),
  (10, 'Backup location', 'Daily backups (30 daily / 12 monthly), quarterly test restore.', '7D – Audit trail and app protection', 'IT', 'Minmoy'),
  (11, 'Keyways to GMD: sold or free', 'Inter-company: keyways to GMD as sale or stock transfer.', '7D – Inter-company', 'Management', NULL),
  (12, 'Pricing basis for Laser orders and GMD job work', 'Group company agreed pricing basis.', '7D – Inter-company', 'Management', NULL),
  (13, 'Who collects current copies of licences and insurance', 'Statutory licences and insurance register.', '7D – Statutory licences and insurance', 'Compliance', NULL),
  (14, 'ISO 9001 status / target', NULL, '7D – Statutory licences and insurance', 'Compliance', NULL),
  (15, 'Asset value threshold', 'Tools above Rs threshold go into the asset register.', '7D – Asset register and capex', 'Assets', NULL),
  (16, 'One-time asset tagging exercise – date', 'Satya, date TBD.', '7D – Asset register and capex', 'Assets', 'Satya Nayak'),
  (17, 'IS standards Ceebuild holds licensed copies of', 'Else buy the core set (Ask Ceebuild).', '7D – Ask Ceebuild', 'IT', NULL),
  (18, 'Other Goel family admin users – names, login e-mails / mobiles', NULL, '7D – Pending inputs to add', 'Admin users', NULL),
  (19, 'Ceebuild website domain / registrar / hosting details', NULL, '7D – Pending inputs to add', 'Digital assets', NULL),
  (20, 'Outreach owner', 'Growth: prospects, vendor registration plan.', '7D – Pending inputs to add', 'Growth', NULL),
  (21, 'Annual target and outside-Laser share', 'MT / value target vs actual.', '7D – Pending inputs to add', 'Growth', NULL),
  (22, 'Existing accounts and admins (LinkedIn, IndiaMART, Google, Facebook)', NULL, '7D – Pending inputs to add', 'Digital assets', NULL),
  (23, 'WhatsApp Business number', NULL, '7D – Pending inputs to add', 'Digital assets', NULL),
  (24, 'OpenAI API key', 'Stored server-side under Integrations.', '7D – Pending inputs to add', 'Digital assets', 'Minmoy'),
  (25, 'Brand template', 'Logo, name, contact, tagline overlay for posters.', '7D – Pending inputs to add', 'Growth', NULL),
  (26, 'Data still needed', 'Tally data via access; quotations and costing sheet; contractor rate agreements and job work orders; scrap / rejection data; current RM / FG stock; old indent sheet; Power BI access.', '10 – Data sources: Still needed', 'Data', NULL)
ON CONFLICT (line_no) DO NOTHING;

-- ---------------------------------------------------------------- follow-ups by category (Home cockpit)
CREATE TABLE IF NOT EXISTS cockpit_followup_items (
  id              SERIAL PRIMARY KEY,
  -- CLIENT | VENDOR | RECEIVABLE | PAYABLE | INTERNAL
  category        TEXT NOT NULL,
  -- e.g. RM supplier, Galvanizer, Contractor, Transporter
  sub_type        TEXT,
  who             TEXT NOT NULL,
  what            TEXT NOT NULL,
  order_id        INT,
  email           TEXT,
  phone           TEXT,
  sent_on         DATE,
  status          TEXT NOT NULL DEFAULT 'OPEN',
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_by_name  TEXT,
  closed_at       TIMESTAMPTZ,
  deleted_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS cockpit_followup_items_status_idx ON cockpit_followup_items (status);
