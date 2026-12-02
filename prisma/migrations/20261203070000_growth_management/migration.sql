-- Growth tab, enquiry pipeline / lost reasons, social + posters, tenders & pricing intelligence,
-- management dashboard + monthly MIS (Puja 01-12-2026, 7C / 7D; consolidated final mail 02-12-2026).
-- Additive only. Defaults marked "pending input" are NULL until management gives the figure.

-- One row (id = 1): every Growth / MIS threshold and flag. Nothing here is a business constant in code.
CREATE TABLE IF NOT EXISTS growth_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  -- Party-name patterns (lower-case, comma separated) clubbed as "Laser (group)".
  laser_party_patterns TEXT NOT NULL DEFAULT 'laser power',
  -- Sellable capacity: MT per working day (NULL = pending input; falls back to the cockpit's actual average output).
  capacity_mt_per_day NUMERIC(10, 2),
  work_days_per_month INTEGER NOT NULL DEFAULT 26,
  -- Target vs actual (pending input from Puja).
  annual_target_mt NUMERIC(12, 2),
  annual_target_value_rs NUMERIC(16, 2),
  outside_laser_share_pct NUMERIC(6, 2),
  dormant_client_days INTEGER NOT NULL DEFAULT 90,
  quote_followup_days TEXT NOT NULL DEFAULT '3,7,15',
  vendor_reg_alert_days INTEGER NOT NULL DEFAULT 30,
  price_band_step NUMERIC(10, 2) NOT NULL DEFAULT 5,
  -- Social media: compliance words and our brand; publishing integrations OFF (stubbed).
  brand_name TEXT NOT NULL DEFAULT 'Ceebuild',
  social_banned_words TEXT NOT NULL DEFAULT 'laser',
  social_publish_enabled BOOLEAN NOT NULL DEFAULT false,
  website_url TEXT,
  -- Posters (OpenAI image API, key from env OPENAI_API_KEY / admin integrations). OFF by default; cap NULL = pending input.
  poster_api_enabled BOOLEAN NOT NULL DEFAULT false,
  poster_model TEXT NOT NULL DEFAULT 'gpt-image-1',
  poster_size TEXT NOT NULL DEFAULT '1024x1024',
  poster_quality TEXT NOT NULL DEFAULT 'medium',
  poster_usd_per_image NUMERIC(10, 4) NOT NULL DEFAULT 0.0420,
  usd_inr NUMERIC(10, 4) NOT NULL DEFAULT 85,
  poster_monthly_cap_rs NUMERIC(12, 2),
  -- Tenders: AI-scan keywords for structure-heavy awards; bid / EMD register off until direct bidding starts.
  tender_keywords TEXT NOT NULL DEFAULT 'structure,tower,lattice,substation,gantry,pole,earthing,fabricat,galvanis,rdss,transmission line',
  tender_register_enabled BOOLEAN NOT NULL DEFAULT false,
  -- Monthly MIS: day of the month the n8n run makes the previous month's MIS (open: confirm date).
  mis_day_of_month INTEGER NOT NULL DEFAULT 5,
  updated_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO growth_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Brand template for poster overlays (pending input: tagline, contact, logo).
CREATE TABLE IF NOT EXISTS brand_template (
  id INTEGER PRIMARY KEY DEFAULT 1,
  company_name TEXT NOT NULL DEFAULT 'Ceebuild Company Pvt. Ltd.',
  tagline TEXT,
  phone TEXT,
  email TEXT,
  website TEXT,
  logo_key TEXT,
  primary_color TEXT NOT NULL DEFAULT '#0f3d7a',
  text_color TEXT NOT NULL DEFAULT '#ffffff',
  updated_by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO brand_template (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Lost-enquiry reason codes (mandatory when an enquiry is marked Lost).
CREATE TABLE IF NOT EXISTS lost_reason_codes (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0
);
INSERT INTO lost_reason_codes (code, label, sort_order) VALUES
  ('PRICE', 'Price higher than L1', 1),
  ('DELIVERY', 'Delivery period', 2),
  ('NOT_APPROVED_VENDOR', 'Not an approved vendor', 3),
  ('TECHNICAL', 'Technical / specification', 4),
  ('PAYMENT_TERMS', 'Payment / credit terms', 5),
  ('LATE_OFFER', 'Offer sent late', 6),
  ('NO_RESPONSE', 'No response from party', 7),
  ('PROJECT_DROPPED', 'Project dropped / deferred', 8),
  ('OTHER', 'Other (see note)', 99)
ON CONFLICT (code) DO NOTHING;

-- Lost / outcome details of an enquiry (reason code, competitor, L1 rate) – one row per enquiry.
CREATE TABLE IF NOT EXISTS enquiry_outcome_details (
  id SERIAL PRIMARY KEY,
  intake_id INTEGER NOT NULL UNIQUE,
  reason_code TEXT,
  competitor TEXT,
  l1_rate_per_kg NUMERIC(12, 2),
  l1_value_rs NUMERIC(16, 2),
  our_rate_per_kg NUMERIC(12, 2),
  item_hint TEXT,
  note TEXT,
  by_name TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Prospect master (EPCs, utilities, OEMs by state / product) with stages.
CREATE TABLE IF NOT EXISTS growth_prospects (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'EPC',
  state TEXT,
  products TEXT,
  stage TEXT NOT NULL DEFAULT 'IDENTIFIED',
  -- MANUAL | AI | TENDER
  source TEXT NOT NULL DEFAULT 'MANUAL',
  source_ref TEXT,
  contact_person TEXT,
  email TEXT,
  phone TEXT,
  website TEXT,
  owner_name TEXT,
  next_action TEXT,
  next_action_date DATE,
  party_id INTEGER,
  notes TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS growth_prospects_key_idx ON growth_prospects (name_key);

-- Vendor registration tracker per client / utility (documents from the admin panel / vendor compliance docs).
CREATE TABLE IF NOT EXISTS vendor_registrations (
  id SERIAL PRIMARY KEY,
  client_name TEXT NOT NULL,
  prospect_id INTEGER,
  portal TEXT,
  registration_no TEXT,
  -- PLANNED | APPLIED | REGISTERED | APPROVED | REJECTED | EXPIRED
  status TEXT NOT NULL DEFAULT 'PLANNED',
  applied_on DATE,
  valid_from DATE,
  valid_to DATE,
  documents TEXT,
  owner_name TEXT,
  notes TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

-- Credentials: reference (auto on order closure) and performance certificate (requested after final payment).
CREATE TABLE IF NOT EXISTS growth_credentials (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL,
  -- REFERENCE | PERFORMANCE_CERT
  kind TEXT NOT NULL,
  client TEXT,
  project TEXT,
  state TEXT,
  value_rs NUMERIC(16, 2),
  mt NUMERIC(12, 3),
  completed_on DATE,
  -- REFERENCE: ENTERED | VERIFIED ; PERFORMANCE_CERT: TO_REQUEST | REQUESTED | RECEIVED | REFUSED
  status TEXT NOT NULL,
  reference_allowed BOOLEAN NOT NULL DEFAULT false,
  requested_on DATE,
  received_on DATE,
  file_key TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT growth_credentials_order_kind_key UNIQUE (order_id, kind)
);

-- Follow-up log: quote follow-ups (day 3 / 7 / 15) and dormant-client reactivation.
CREATE TABLE IF NOT EXISTS growth_followups (
  id SERIAL PRIMARY KEY,
  -- QUOTE | DORMANT
  kind TEXT NOT NULL,
  ref_key TEXT NOT NULL,
  step INTEGER NOT NULL DEFAULT 0,
  channel TEXT NOT NULL DEFAULT 'CALL',
  note TEXT,
  by_name TEXT,
  done_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS growth_followups_ref_idx ON growth_followups (kind, ref_key);

CREATE TABLE IF NOT EXISTS growth_campaigns (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  channel TEXT,
  start_date DATE,
  end_date DATE,
  -- PLANNED | RUNNING | DONE
  status TEXT NOT NULL DEFAULT 'PLANNED',
  leads INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

-- Social media drafts -> compliance check -> Puja approval -> publish queue (integrations stubbed, flag OFF).
CREATE TABLE IF NOT EXISTS social_posts (
  id SERIAL PRIMARY KEY,
  platform TEXT NOT NULL,
  campaign_id INTEGER,
  title TEXT,
  body TEXT NOT NULL,
  image_key TEXT,
  link_url TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  compliance JSONB NOT NULL DEFAULT '[]',
  checked_at TIMESTAMPTZ,
  approved_by_name TEXT,
  approved_at TIMESTAMPTZ,
  reject_note TEXT,
  scheduled_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  publish_result TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS social_posts_status_idx ON social_posts (status);

-- Poster requests (OpenAI image API): request built and costed first; the call only when enabled and within the cap.
CREATE TABLE IF NOT EXISTS poster_requests (
  id SERIAL PRIMARY KEY,
  purpose TEXT NOT NULL DEFAULT 'GENERIC',
  brief TEXT NOT NULL,
  photo_key TEXT,
  options INTEGER NOT NULL DEFAULT 2,
  request JSONB,
  est_cost_rs NUMERIC(12, 2),
  -- BUILT | BLOCKED | SENT | DONE | FAILED | APPROVED
  status TEXT NOT NULL DEFAULT 'BUILT',
  status_note TEXT,
  image_keys JSONB NOT NULL DEFAULT '[]',
  chosen_index INTEGER,
  approved_by_name TEXT,
  approved_at TIMESTAMPTZ,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

-- Paid AI spend ledger (posters now; any metered API later). month = yyyy-mm.
CREATE TABLE IF NOT EXISTS ai_spend_ledger (
  id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  purpose TEXT NOT NULL,
  ref_table TEXT,
  ref_id INTEGER,
  month TEXT NOT NULL,
  units INTEGER NOT NULL DEFAULT 0,
  est_cost_rs NUMERIC(12, 2) NOT NULL DEFAULT 0,
  actual_cost_rs NUMERIC(12, 2),
  -- RESERVED | SPENT | RELEASED
  status TEXT NOT NULL DEFAULT 'RESERVED',
  by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_spend_ledger_month_idx ON ai_spend_ledger (provider, month);

-- Tender awards posted by n8n (AI scan of utility tenders / awards) -> EPC prospects.
CREATE TABLE IF NOT EXISTS tender_awards (
  id SERIAL PRIMARY KEY,
  source TEXT NOT NULL,
  tender_no TEXT NOT NULL,
  utility TEXT,
  state TEXT,
  title TEXT NOT NULL,
  awarded_to TEXT NOT NULL,
  awarded_key TEXT NOT NULL,
  value_rs NUMERIC(18, 2),
  award_date DATE,
  url TEXT,
  structure_heavy BOOLEAN NOT NULL DEFAULT false,
  prospect_id INTEGER,
  raw JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tender_awards_key UNIQUE (source, tender_no, awarded_key)
);

-- Tender bid / EMD register (built, disabled by growth_settings.tender_register_enabled).
CREATE TABLE IF NOT EXISTS tender_bids (
  id SERIAL PRIMARY KEY,
  tender_no TEXT NOT NULL,
  utility TEXT,
  title TEXT,
  due_date DATE,
  emd_rs NUMERIC(16, 2),
  emd_mode TEXT,
  emd_ref TEXT,
  emd_paid_on DATE,
  emd_returned_on DATE,
  -- PLANNED | SUBMITTED | WON | LOST | WITHDRAWN
  status TEXT NOT NULL DEFAULT 'PLANNED',
  notes TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

-- Monthly MIS snapshot (locked month), commentary edited / approved by Puja, PDF in S3.
CREATE TABLE IF NOT EXISTS mis_snapshots (
  id SERIAL PRIMARY KEY,
  month TEXT NOT NULL UNIQUE,
  data JSONB NOT NULL DEFAULT '{}',
  -- DRAFT | LOCKED
  status TEXT NOT NULL DEFAULT 'DRAFT',
  commentary TEXT,
  -- PLACEHOLDER | DRAFT | APPROVED
  commentary_status TEXT NOT NULL DEFAULT 'PLACEHOLDER',
  commentary_by_name TEXT,
  approved_by_name TEXT,
  approved_at TIMESTAMPTZ,
  pdf_key TEXT,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  generated_by_name TEXT,
  locked_at TIMESTAMPTZ,
  locked_by_name TEXT
);

-- Monthly review: action log against a MIS month.
CREATE TABLE IF NOT EXISTS mis_review_actions (
  id SERIAL PRIMARY KEY,
  month TEXT NOT NULL,
  section TEXT,
  action TEXT NOT NULL,
  owner_name TEXT,
  due_date DATE,
  -- OPEN | DONE | DROPPED
  status TEXT NOT NULL DEFAULT 'OPEN',
  outcome TEXT,
  closed_at TIMESTAMPTZ,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS mis_review_actions_month_idx ON mis_review_actions (month);
