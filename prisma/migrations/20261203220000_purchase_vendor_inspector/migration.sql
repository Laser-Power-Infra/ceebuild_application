-- Round 3 (02-12-2026): purchase extras (WP7), vendor approval GSTIN + documents grace (WP8),
-- inspection nomination + inspector register (WP9). Additive only.

-- ---------- WP7 vendor rating A–D (D = on hold)
CREATE TABLE IF NOT EXISTS vendor_rating_reviews (
  id SERIAL PRIMARY KEY,
  party_id INTEGER NOT NULL,
  period_from DATE NULL,
  period_to DATE NULL,
  ontime_score NUMERIC(6,2) NULL,
  qty_score NUMERIC(6,2) NULL,
  dims_score NUMERIC(6,2) NULL,
  tc_score NUMERIC(6,2) NULL,
  quality_score NUMERIC(6,2) NULL,
  price_score NUMERIC(6,2) NULL,
  score INTEGER NULL,
  grade TEXT NULL,
  put_on_hold BOOLEAN NOT NULL DEFAULT false,
  remarks TEXT NULL,
  rated_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS vendor_rating_reviews_party_idx ON vendor_rating_reviews (party_id);

-- ---------- WP7 acceptance rules per category (+ vendor-specific limits)
CREATE TABLE IF NOT EXISTS purchase_acceptance_rules (
  id SERIAL PRIMARY KEY,
  category TEXT NOT NULL,
  party_id INTEGER NULL,
  excess_pct_max NUMERIC(8,3) NULL,
  short_pct_max NUMERIC(8,3) NULL,
  length_allow_mm INTEGER NULL,
  weight_tol_pct NUMERIC(8,3) NULL,
  tc_mandatory BOOLEAN NOT NULL DEFAULT false,
  rate_per_po BOOLEAN NOT NULL DEFAULT true,
  remarks TEXT NULL,
  pending_input BOOLEAN NOT NULL DEFAULT false,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_acceptance_rules_key ON purchase_acceptance_rules (category, coalesce(party_id, 0)) WHERE deleted_at IS NULL;
INSERT INTO purchase_acceptance_rules (category, party_id, excess_pct_max, short_pct_max, length_allow_mm, weight_tol_pct, tc_mandatory, rate_per_po, remarks, pending_input)
SELECT v.category, v.party_id, v.excess_pct_max, v.short_pct_max, v.length_allow_mm, v.weight_tol_pct, v.tc_mandatory, v.rate_per_po, v.remarks, v.pending_input FROM (VALUES
  ('RM', NULL::int, 2.0::numeric, NULL::numeric, 30, 2.5::numeric, true, true, 'Puja: RM excess up to +2 %, lengths per vendor allowance, IS weight tolerance, TC mandatory, rate per PO', true),
  ('FASTENER', NULL::int, 2.0::numeric, NULL::numeric, NULL::int, NULL::numeric, true, true, 'Default – confirm', true),
  ('CONSUMABLE', NULL::int, 5.0::numeric, NULL::numeric, NULL::int, NULL::numeric, false, true, 'Default – confirm', true),
  ('TOOLING', NULL::int, 0.0::numeric, NULL::numeric, NULL::int, NULL::numeric, false, true, 'Default – confirm', true),
  ('SPARE', NULL::int, 0.0::numeric, NULL::numeric, NULL::int, NULL::numeric, false, true, 'Default – confirm', true),
  ('CAPITAL', NULL::int, 0.0::numeric, NULL::numeric, NULL::int, NULL::numeric, false, true, 'Default – confirm', true),
  ('EARTHING', NULL::int, 2.0::numeric, NULL::numeric, NULL::int, 2.5::numeric, true, true, 'Default – confirm', true),
  ('SERVICE', NULL::int, 0.0::numeric, NULL::numeric, NULL::int, NULL::numeric, false, true, 'Default – confirm', true)
) AS v(category, party_id, excess_pct_max, short_pct_max, length_allow_mm, weight_tol_pct, tc_mandatory, rate_per_po, remarks, pending_input)
WHERE NOT EXISTS (SELECT 1 FROM purchase_acceptance_rules r WHERE r.category = v.category AND r.party_id IS NULL AND r.deleted_at IS NULL);

CREATE TABLE IF NOT EXISTS purchase_receipt_checks (
  id SERIAL PRIMARY KEY,
  proposal_id INTEGER NOT NULL,
  rule_id INTEGER NULL,
  ordered_qty NUMERIC(14,3) NULL,
  received_qty NUMERIC(14,3) NULL,
  length_dev_mm INTEGER NULL,
  weight_dev_pct NUMERIC(8,3) NULL,
  tc_received BOOLEAN NULL,
  po_rate NUMERIC(14,2) NULL,
  invoice_rate NUMERIC(14,2) NULL,
  accepted BOOLEAN NOT NULL,
  failures TEXT[] NOT NULL DEFAULT '{}',
  checked_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_receipt_checks_prop_idx ON purchase_receipt_checks (proposal_id);

-- ---------- WP7 vendor acknowledgement: committed / revised dates
CREATE TABLE IF NOT EXISTS purchase_vendor_acks (
  id SERIAL PRIMARY KEY,
  proposal_id INTEGER NOT NULL,
  committed_date DATE NULL,
  revised_date DATE NULL,
  revision_reason TEXT NULL,
  ack_mode TEXT NULL,
  ack_ref TEXT NULL,
  file_key TEXT NULL,
  file_name TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_vendor_acks_prop_idx ON purchase_vendor_acks (proposal_id);

-- ---------- WP7 emergency purchase / small cash purchase (bill photo)
CREATE TABLE IF NOT EXISTS purchase_cash_buys (
  id SERIAL PRIMARY KEY,
  buy_no TEXT NOT NULL,
  kind TEXT NOT NULL,
  buy_date DATE NOT NULL,
  vendor_name TEXT NULL,
  vendor_party_id INTEGER NULL,
  category TEXT NULL,
  items TEXT NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  reason TEXT NULL,
  order_id INTEGER NULL,
  bill_file_key TEXT NULL,
  bill_file_name TEXT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  decided_by_name TEXT NULL,
  decided_at TIMESTAMPTZ(6) NULL,
  decision_remark TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS purchase_cash_buys_no_key ON purchase_cash_buys (buy_no);

-- ---------- WP7 AI new-vendor suggestions (admin-triggered, guarded; probation; master entry after approval)
CREATE TABLE IF NOT EXISTS vendor_suggestions (
  id SERIAL PRIMARY KEY,
  category TEXT NOT NULL,
  item_text TEXT NULL,
  name TEXT NOT NULL,
  city TEXT NULL,
  state TEXT NULL,
  gstin TEXT NULL,
  gstin_ok BOOLEAN NOT NULL DEFAULT false,
  mill_authorised BOOLEAN NULL,
  source_url TEXT NULL,
  reason TEXT NULL,
  status TEXT NOT NULL DEFAULT 'SUGGESTED',
  party_id INTEGER NULL,
  probation_till DATE NULL,
  created_by_name TEXT NULL,
  decided_by_name TEXT NULL,
  decided_at TIMESTAMPTZ(6) NULL,
  decision_remark TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS vendor_exclusions (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  gstin TEXT NULL,
  reason TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);

-- ---------- WP8 GSTIN check + portal verification, documents-pending grace
CREATE TABLE IF NOT EXISTS vendor_gst_checks (
  id SERIAL PRIMARY KEY,
  party_id INTEGER NOT NULL,
  gstin TEXT NOT NULL,
  format_ok BOOLEAN NOT NULL DEFAULT false,
  checksum_ok BOOLEAN NOT NULL DEFAULT false,
  portal_verified BOOLEAN NOT NULL DEFAULT false,
  portal_legal_name TEXT NULL,
  portal_trade_name TEXT NULL,
  portal_status TEXT NULL,
  mismatches TEXT[] NOT NULL DEFAULT '{}',
  file_key TEXT NULL,
  file_name TEXT NULL,
  verified_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_gst_checks_party_idx ON vendor_gst_checks (party_id);
CREATE TABLE IF NOT EXISTS vendor_doc_grace (
  party_id INTEGER PRIMARY KEY,
  started_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  reason TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- ---------- WP9 inspector register + nominations
CREATE TABLE IF NOT EXISTS inspection_inspectors (
  id SERIAL PRIMARY KEY,
  agency TEXT NOT NULL,
  name TEXT NOT NULL,
  designation TEXT NULL,
  mobile TEXT NULL,
  email TEXT NULL,
  id_no TEXT NULL,
  remarks TEXT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS inspection_inspectors_agency_idx ON inspection_inspectors (upper(agency));
CREATE TABLE IF NOT EXISTS inspection_nominations (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL,
  call_id INTEGER NULL,
  agency TEXT NOT NULL,
  inspector_id INTEGER NULL,
  inspector_name TEXT NOT NULL,
  letter_no TEXT NULL,
  letter_date DATE NULL,
  inspection_from DATE NULL,
  inspection_to DATE NULL,
  place TEXT NULL,
  source TEXT NOT NULL,
  thread_ref TEXT NULL,
  file_key TEXT NULL,
  file_name TEXT NULL,
  ai_read BOOLEAN NOT NULL DEFAULT false,
  remarks TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS inspection_nominations_order_idx ON inspection_nominations (order_id);

-- ---------- settings (seeded defaults, editable on Execution settings / Admin settings)
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('VENDOR_GRADE_A_MIN', '85', 'Vendor rating: grade A from score', 'Purchase', true),
  ('VENDOR_GRADE_B_MIN', '70', 'Vendor rating: grade B from score', 'Purchase', true),
  ('VENDOR_GRADE_C_MIN', '50', 'Vendor rating: grade C from score (below = D, vendor on hold)', 'Purchase', true),
  ('VENDOR_RATING_WEIGHTS', 'ontime:25,qty:15,dims:15,tc:15,quality:20,price:10', 'Vendor rating weights (on-time, quantity, dimensions, TC, quality in use, price)', 'Purchase', true),
  ('DELIVERY_RISK_DAYS', '3', 'PO due within N days without vendor acknowledgement = at risk', 'Purchase', true),
  ('SMALL_CASH_MAX_RS', '5000', 'Small cash purchase limit (Rs, bill photo mandatory)', 'Purchase', true),
  ('EMERGENCY_APPROVAL_HOURS', '24', 'Emergency purchase: post-facto approval due within N hours', 'Purchase', true),
  ('VENDOR_SUGGEST_MAX', '5', 'AI new-vendor suggestions per request (admin-triggered)', 'Purchase', true)
ON CONFLICT (key) DO NOTHING;
INSERT INTO admin_settings (key, value, label, pending) VALUES
  ('VENDOR_DOCS_GRACE_DAYS', '30', 'Existing vendors: days to collect documents ("documents pending" – PO allowed meanwhile)', false)
ON CONFLICT (key) DO NOTHING;
-- AI purposes of this round (admin-triggered only).
UPDATE ai_guard_settings SET value = value || ',vendor_suggest,nomination_read'
WHERE key = 'ai_allowed_purposes' AND value NOT LIKE '%vendor_suggest%';
