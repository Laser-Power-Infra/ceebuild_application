-- Satya's production-role app (spec 7A, Puja 01-12-2026) + open stock for immediate start (spec 7D, 02-12-2026).
-- Additive only.

-- Interim settings (key / value rows). pending_input = waiting for Puja's confirmation.
CREATE TABLE IF NOT EXISTS satya_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  label TEXT NOT NULL,
  pending_input BOOLEAN NOT NULL DEFAULT false,
  note TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

INSERT INTO satya_settings (key, value, label, pending_input, note) VALUES
  ('READY_DEFINITION', 'GALV_POST_CHECKED', '"Ready" means', true, 'GALV_POST_CHECKED = galvanised and post-galvanising checks passed (interim); GALVANISED = back from the galvaniser'),
  ('INSPECTION_VEHICLE_MT', '20', 'Inspection trigger: vehicle load (MT, default per order)', false, 'Editable per order on the Summary page'),
  ('INSPECTION_NOTICE_TO', 'Arpan', 'Inspection notice goes to', false, NULL),
  ('INSPECTION_NOTICE_MOBILE', '', 'Inspection notice mobile (WhatsApp)', true, 'Arpan''s mobile – pending'),
  ('PUJA_NOTICE_MOBILE', '', 'Puja mobile (LCC notices, WhatsApp)', true, 'pending'),
  ('INSPECTION_HOLD_ON_TBA', 'true', 'Hold the notice while a TO BE ARRANGED flag is open', true, 'interim'),
  ('LCC_NOTICE_PUJA_ONLY', 'true', 'LCC orders: notice to Puja only', true, 'interim'),
  ('LCC_CLIENT_MATCH', 'LCC', 'LCC order = client / end client / project contains', true, NULL),
  ('INSPECTION_NOTICE_AUTO_SEND', 'false', 'Send inspection notices on WhatsApp (OFF = logged "would send")', false, 'Keep OFF in development'),
  ('STOCK_VALUATION', 'RM_RATE', 'Stock valued at', true, 'RM_RATE = RM purchase rate only (interim); RM_PLUS_PROCESSING = add processing cost to date'),
  ('PROCESSING_RS_PER_KG', '0', 'Processing cost to date (Rs/kg, when valuation adds it)', true, NULL),
  ('MACHINE_BEHIND_PCT', '70', 'Machine behind plan below (% made of plan)', false, NULL),
  ('CAPACITY_AMBER_PCT', '85', 'Machine capacity bar amber above (%)', false, NULL),
  ('CAPACITY_RED_PCT', '100', 'Machine capacity bar red above (%)', false, NULL),
  ('STOCK_CUT_ALLOWANCE_MM', '3', 'Open stock: allowance per cut (mm, length >= cut + allowance)', true, 'saw kerf 3 mm per cut'),
  ('STOCK_MATCH_SAME_GRADE', 'true', 'Open stock: grade must match when both are known', false, NULL)
ON CONFLICT (key) DO NOTHING;

-- Per-order execution settings (vehicle load for the inspection trigger).
CREATE TABLE IF NOT EXISTS order_exec_settings (
  order_id INT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  vehicle_load_mt DECIMAL(8,3) NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- Order execution plan log: inspection notices, stock reassignments, stock allocations.
CREATE TABLE IF NOT EXISTS exec_plan_log (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  load_no INT NULL,
  ready_kg DECIMAL(16,3) NULL,
  recipient TEXT NULL,
  status TEXT NOT NULL,
  reason TEXT NULL,
  message TEXT NULL,
  ref_id INT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS exec_plan_log_order_idx ON exec_plan_log(order_id, kind);

-- "Plan a stage" production cards (every stage, machine + operator).
CREATE TABLE IF NOT EXISTS stage_cards (
  id SERIAL PRIMARY KEY,
  card_no TEXT NOT NULL UNIQUE,
  stage TEXT NOT NULL,
  operation TEXT NULL,
  machine_id INT NULL REFERENCES machines(id) ON DELETE SET NULL,
  machine_code TEXT NULL,
  operator_kind TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  contractor_party_id INT NULL,
  contractor_rate_per_kg DECIMAL(12,2) NULL,
  plan_id INT NULL,
  galv_challan_id INT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  note TEXT NULL,
  card_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_by_id INT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ(6) NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  deleted_reason TEXT NULL
);
CREATE INDEX IF NOT EXISTS stage_cards_stage_idx ON stage_cards(stage, status);
CREATE INDEX IF NOT EXISTS stage_cards_machine_idx ON stage_cards(machine_id);

CREATE TABLE IF NOT EXISTS stage_card_lines (
  id SERIAL PRIMARY KEY,
  card_id INT NOT NULL REFERENCES stage_cards(id) ON DELETE CASCADE,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  mark_no TEXT NOT NULL,
  card_line_id INT NULL,
  section_key TEXT NULL,
  section_label TEXT NULL,
  length_mm INT NULL,
  part_code TEXT NULL,
  planned_pcs INT NOT NULL,
  done_pcs INT NOT NULL DEFAULT 0,
  unit_wt_kg DECIMAL(14,3) NULL
);
CREATE INDEX IF NOT EXISTS stage_card_lines_card_idx ON stage_card_lines(card_id);
CREATE INDEX IF NOT EXISTS stage_card_lines_order_idx ON stage_card_lines(order_id, mark_no);

CREATE TABLE IF NOT EXISTS stage_card_entries (
  id SERIAL PRIMARY KEY,
  card_id INT NOT NULL REFERENCES stage_cards(id) ON DELETE CASCADE,
  line_id INT NOT NULL REFERENCES stage_card_lines(id) ON DELETE CASCADE,
  entry_date DATE NOT NULL,
  shift TEXT NULL,
  qty INT NOT NULL,
  kg DECIMAL(14,3) NULL,
  operator_name TEXT NULL,
  production_entries_id INT NULL,
  ref TEXT NULL,
  created_by_id INT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stage_card_entries_card_idx ON stage_card_entries(card_id);

-- Unassigned cut pieces (stock take / overrun pieces): "Cut not assigned" + open stock matcher.
CREATE TABLE IF NOT EXISTS cut_piece_stock (
  id SERIAL PRIMARY KEY,
  section_key TEXT NOT NULL,
  section_label TEXT NULL,
  grade TEXT NULL,
  length_mm INT NOT NULL,
  pcs INT NOT NULL,
  part_code TEXT NULL,
  mark_no TEXT NULL,
  from_order_id INT NULL,
  heat_no TEXT NULL,
  tc_ref TEXT NULL,
  nabl_open BOOLEAN NOT NULL DEFAULT false,
  physical_verification_pending BOOLEAN NOT NULL DEFAULT true,
  location TEXT NULL,
  note TEXT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cut_piece_stock_section_idx ON cut_piece_stock(section_key);

-- Open stock allocations to orders (Puja approves once per order through approval_requests).
-- Traceability (grade, heat no., NABL flag) and "physical verification pending" travel with the allocation.
CREATE TABLE IF NOT EXISTS stock_allocations (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  source_kind TEXT NOT NULL,
  source_id INT NOT NULL,
  section_key TEXT NOT NULL,
  source_length_mm INT NOT NULL,
  bars INT NOT NULL,
  bom_piece_id INT NULL,
  mark_no TEXT NOT NULL,
  part_code TEXT NULL,
  cut_length_mm INT NOT NULL,
  pcs INT NOT NULL,
  kg DECIMAL(14,3) NULL,
  grade TEXT NULL,
  heat_no TEXT NULL,
  nabl_open BOOLEAN NOT NULL DEFAULT false,
  physical_verification_pending BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'PENDING',
  approval_request_id INT NULL,
  reserved_stock_id INT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS stock_allocations_order_idx ON stock_allocations(order_id, status);
