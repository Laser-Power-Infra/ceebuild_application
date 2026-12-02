-- Stores, scrap, RM inward with TC, galvanising receipt, rework tab, backward traceability
-- (Puja 01-12-2026, spec 7B + section 2 vendor master rule). Additive only. Plain integer references to
-- existing tables (no foreign keys into them); defaults seeded with ON CONFLICT DO NOTHING.

-- ---------------------------------------------------------------- settings (one row)
CREATE TABLE IF NOT EXISTS stores_settings (
  id INT PRIMARY KEY DEFAULT 1,
  -- WhatsApp receipt note to the vendor on every receipt. OFF = queued as HELD ("would send"), never sent.
  receipt_note_auto_send BOOLEAN NOT NULL DEFAULT FALSE,
  -- Weekly Hindi voice note to the MD on scrap ready / at the threshold. OFF = n8n gets due=false.
  scrap_voice_auto_send BOOLEAN NOT NULL DEFAULT FALSE,
  scrap_ready_threshold_kg DECIMAL(12,3) NOT NULL DEFAULT 1500,
  -- 0 = Sunday … 6 = Saturday
  scrap_voice_weekday INT NOT NULL DEFAULT 6,
  -- MD's WhatsApp number: PENDING INPUT (Minmoy has it). NULL = no voice note is sent.
  md_whatsapp TEXT NULL,
  md_name TEXT NOT NULL DEFAULT 'Rakhi ma''am (MD)',
  own_vehicle_capacity_kg DECIMAL(12,3) NOT NULL DEFAULT 1500,
  -- Fallback zinc % when a section has no thickness band (null = Costing Master GALV_ZINC_PCT only).
  galv_zinc_fallback_pct DECIMAL(6,3) NULL,
  -- Weighbridge difference that is flagged (% of challan weight).
  weighbridge_tol_pct DECIMAL(6,3) NOT NULL DEFAULT 1,
  -- AI reading of heat nos from the mill TC (Gemini through the existing helper). OFF = typed only.
  tc_ai_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  tc_default_grade TEXT NOT NULL DEFAULT 'E250',
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO stores_settings (id) VALUES (1) ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- WhatsApp outbox (receipt notes, voice notes)
CREATE TABLE IF NOT EXISTS wa_outbox (
  id SERIAL PRIMARY KEY,
  -- RM_RECEIPT_NOTE | SCRAP_VOICE
  kind TEXT NOT NULL,
  to_number TEXT NULL,
  to_name TEXT NULL,
  body TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'en',
  ref_table TEXT NULL,
  ref_id INT NULL,
  -- QUEUED | HELD_AUTO_SEND_OFF | NO_NUMBER | SENT | FAILED | CANCELLED
  status TEXT NOT NULL,
  error TEXT NULL,
  provider_id TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS wa_outbox_status_idx ON wa_outbox(status, kind);
CREATE INDEX IF NOT EXISTS wa_outbox_ref_idx ON wa_outbox(ref_table, ref_id);

-- ---------------------------------------------------------------- RM inward: Puja decides rejections
CREATE TABLE IF NOT EXISTS rm_lot_reviews (
  id SERIAL PRIMARY KEY,
  lot_id INT NOT NULL UNIQUE,
  proposed TEXT NOT NULL,
  proposed_reason TEXT NULL,
  -- ACCEPT | REJECT | NULL (pending)
  puja_decision TEXT NULL,
  remark TEXT NULL,
  decided_by_name TEXT NULL,
  decided_at TIMESTAMPTZ(6) NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- mill TCs
CREATE TABLE IF NOT EXISTS rm_tc_docs (
  id SERIAL PRIMARY KEY,
  receipt_id INT NOT NULL,
  file_key TEXT NULL,
  file_name TEXT NULL,
  file_hash TEXT NULL,
  version INT NOT NULL DEFAULT 1,
  supersedes_id INT NULL,
  mill TEXT NULL,
  tc_no TEXT NULL,
  tc_date DATE NULL,
  -- clerical header fields as typed / read: {customerName, consignee, poRef, invoiceNo, vehicleNo, ...}
  header JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- PENDING_REVIEW | APPROVED | AUTO_APPROVED_CLERICAL | REJECTED | SUPERSEDED
  status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
  diff JSONB NULL,
  ai_extract JSONB NULL,
  ai_model TEXT NULL,
  ai_at TIMESTAMPTZ(6) NULL,
  reviewed_by_name TEXT NULL,
  reviewed_at TIMESTAMPTZ(6) NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rm_tc_docs_receipt_idx ON rm_tc_docs(receipt_id);
CREATE INDEX IF NOT EXISTS rm_tc_docs_hash_idx ON rm_tc_docs(file_hash);

CREATE TABLE IF NOT EXISTS rm_tc_heats (
  id SERIAL PRIMARY KEY,
  tc_id INT NOT NULL REFERENCES rm_tc_docs(id) ON DELETE CASCADE,
  heat_no TEXT NOT NULL,
  grade TEXT NULL,
  section_label TEXT NULL,
  qty_kg DECIMAL(14,3) NULL,
  chem JSONB NOT NULL DEFAULT '{}'::jsonb,
  mech JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- internal only, never on a client document
  flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  clear BOOLEAN NOT NULL DEFAULT FALSE,
  -- receipt lot carrying this heat (rm_receipt_lots.id)
  lot_id INT NULL
);
CREATE INDEX IF NOT EXISTS rm_tc_heats_tc_idx ON rm_tc_heats(tc_id);

CREATE TABLE IF NOT EXISTS tc_limits (
  id SERIAL PRIMARY KEY,
  grade TEXT NOT NULL,
  param TEXT NOT NULL,
  min_value DECIMAL(10,4) NULL,
  max_value DECIMAL(10,4) NULL,
  unit TEXT NULL,
  is_ref TEXT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_name TEXT NULL,
  UNIQUE (grade, param)
);
-- IS 2062:2011 E250 (A/BR/B0/C) ladle analysis + mechanical (thickness < 20 mm). Editable master.
INSERT INTO tc_limits (grade, param, min_value, max_value, unit, is_ref) VALUES
  ('E250', 'C', NULL, 0.23, '%', 'IS 2062 Table 1'),
  ('E250', 'Mn', NULL, 1.50, '%', 'IS 2062 Table 1'),
  ('E250', 'S', NULL, 0.045, '%', 'IS 2062 Table 1'),
  ('E250', 'P', NULL, 0.045, '%', 'IS 2062 Table 1'),
  ('E250', 'Si', NULL, 0.40, '%', 'IS 2062 Table 1'),
  ('E250', 'CE', NULL, 0.42, '%', 'IS 2062 Table 1'),
  ('E250', 'YS', 250, NULL, 'MPa', 'IS 2062 Table 2'),
  ('E250', 'UTS', 410, NULL, 'MPa', 'IS 2062 Table 2'),
  ('E250', 'EL', 23, NULL, '%', 'IS 2062 Table 2')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- incoming checklist per IS
CREATE TABLE IF NOT EXISTS rm_incoming_check_items (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  is_ref TEXT NOT NULL,
  applies_to TEXT[] NOT NULL DEFAULT '{}',
  mandatory BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE
);
INSERT INTO rm_incoming_check_items (code, label, is_ref, applies_to, mandatory, sort_order) VALUES
  ('TC_MATCH', 'Mill TC received and heat nos. on TC match the bars / tags', 'IS 2062 cl. 15 / IS 808', '{}', TRUE, 10),
  ('MARKING', 'Heat no. / make marking or tag on bars / bundles', 'IS 2062 cl. 14', '{}', TRUE, 20),
  ('SURFACE', 'Surface free from cracks, laminations, seams, pitting, heavy rust', 'IS 2062 cl. 7', '{}', TRUE, 30),
  ('DIMENSION', 'Section size / thickness checked with vernier at 3 places (within IS 1852 tolerance)', 'IS 1852', '{}', TRUE, 40),
  ('LENGTH', 'Lengths measured (no negative tolerance)', 'PO / supply condition', '{}', TRUE, 50),
  ('STRAIGHT', 'Straightness / twist acceptable', 'IS 1852', '{}', TRUE, 60),
  ('WEIGHT', 'Weight per metre checked on sample bars', 'IS 808 / IS 1852', '{}', FALSE, 70),
  ('PIPE_ENDS', 'Pipe ends square, class marking / colour band as ordered', 'IS 1239 Pt 1', '{PIPE}', TRUE, 80),
  ('PLATE_EDGE', 'Plate edges and flatness acceptable', 'IS 2062 / IS 1852', '{PLATE}', TRUE, 90),
  ('BUNDLING', 'Sections segregated and bundled in the vehicle', 'Supply condition 3', '{}', FALSE, 100),
  ('SPACERS', 'Flats on wooden spacers with sling clearance', 'Supply condition 4', '{FLAT}', FALSE, 110)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS rm_incoming_checks (
  id SERIAL PRIMARY KEY,
  receipt_id INT NOT NULL,
  code TEXT NOT NULL,
  -- OK | NOT_OK | NA
  result TEXT NOT NULL,
  remark TEXT NULL,
  checked_by_name TEXT NULL,
  checked_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE (receipt_id, code)
);

-- ---------------------------------------------------------------- galvanising: zinc norms, challan details, items, samples
CREATE TABLE IF NOT EXISTS galv_zinc_norms (
  id SERIAL PRIMARY KEY,
  thk_from_mm DECIMAL(6,2) NOT NULL,
  thk_to_mm DECIMAL(6,2) NULL,
  zinc_pct DECIMAL(6,3) NOT NULL,
  min_dft_um DECIMAL(8,2) NULL,
  effective_from DATE NOT NULL DEFAULT DATE '2026-01-01',
  note TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE (thk_from_mm, effective_from)
);
-- Zinc % defaults: PENDING CONFIRMATION by Puja (thin sections pick up more zinc). Min DFT = ISO 1461 local mean.
INSERT INTO galv_zinc_norms (thk_from_mm, thk_to_mm, zinc_pct, min_dft_um, note) VALUES
  (0, 1.5, 9.0, 45, 'Default – pending confirmation'),
  (1.5, 3, 7.5, 55, 'Default – pending confirmation'),
  (3, 6, 6.0, 70, 'Default – pending confirmation'),
  (6, NULL, 4.5, 85, 'Default – pending confirmation')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS galv_challan_ext (
  challan_id INT PRIMARY KEY,
  zinc_sent_kg DECIMAL(14,3) NULL,
  zinc_norm_kg DECIMAL(14,3) NULL,
  zinc_issue_id INT NULL,
  weighbridge_name TEXT NULL,
  weighbridge_kg DECIMAL(14,3) NULL,
  weighbridge_slip TEXT NULL,
  own_vehicle BOOLEAN NOT NULL DEFAULT FALSE,
  vehicle_no TEXT NULL,
  mixed BOOLEAN NOT NULL DEFAULT FALSE,
  remarks TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS galv_challan_items (
  id SERIAL PRIMARY KEY,
  challan_id INT NOT NULL,
  direction TEXT NOT NULL,
  order_id INT NULL,
  section_type TEXT NOT NULL,
  size TEXT NOT NULL,
  length_mm INT NULL,
  mark_no TEXT NULL,
  pieces INT NOT NULL,
  weight_kg DECIMAL(14,3) NULL,
  out_item_id INT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS galv_challan_items_challan_idx ON galv_challan_items(challan_id);
CREATE INDEX IF NOT EXISTS galv_challan_items_out_idx ON galv_challan_items(out_item_id);

CREATE TABLE IF NOT EXISTS galv_samples (
  id SERIAL PRIMARY KEY,
  in_challan_id INT NOT NULL,
  lot_pcs INT NOT NULL,
  sample_size INT NOT NULL,
  min_dft_um DECIMAL(8,2) NULL,
  -- [{pieceNo, dftUm: number[], adhesionOk, visualOk}]
  readings JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- PASS | FAIL | INCOMPLETE
  result TEXT NOT NULL DEFAULT 'INCOMPLETE',
  mean_dft_um DECIMAL(8,2) NULL,
  remarks TEXT NULL,
  checked_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE (in_challan_id)
);

-- ---------------------------------------------------------------- scrap
CREATE TABLE IF NOT EXISTS scrap_entries (
  id SERIAL PRIMARY KEY,
  entry_date DATE NOT NULL,
  -- CUT_AUTO | MANUAL
  source TEXT NOT NULL,
  section_key TEXT NULL,
  section_label TEXT NULL,
  card_id INT NULL,
  ref TEXT NULL,
  end_mm INT NULL,
  kg DECIMAL(14,3) NOT NULL,
  remarks TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS scrap_entries_card_auto_key ON scrap_entries(card_id) WHERE source = 'CUT_AUTO';

CREATE TABLE IF NOT EXISTS scrap_sales (
  id SERIAL PRIMARY KEY,
  sale_date DATE NOT NULL,
  buyer TEXT NOT NULL,
  challan_no TEXT NULL,
  kg DECIMAL(14,3) NOT NULL,
  rate DECIMAL(12,2) NULL,
  weighbridge_slip TEXT NULL,
  remarks TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS scrap_notices (
  id SERIAL PRIMARY KEY,
  notice_date DATE NOT NULL,
  reason TEXT NOT NULL,
  yard_kg DECIMAL(14,3) NOT NULL,
  text_hi TEXT NOT NULL,
  to_number TEXT NULL,
  -- DUE (handed to n8n) | SENT | FAILED
  status TEXT NOT NULL DEFAULT 'DUE',
  outbox_id INT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- stores master, moves (issue / fasteners inward), complaints
CREATE TABLE IF NOT EXISTS store_items (
  id SERIAL PRIMARY KEY,
  item_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'OTHER',
  uom TEXT NOT NULL DEFAULT 'NOS',
  spec TEXT NULL,
  location TEXT NULL,
  min_stock DECIMAL(14,3) NULL,
  proposed_min DECIMAL(14,3) NULL,
  -- PROPOSED | APPROVED | REJECTED | NULL
  proposal_status TEXT NULL,
  proposed_by_name TEXT NULL,
  proposed_at TIMESTAMPTZ(6) NULL,
  approved_by_name TEXT NULL,
  approved_at TIMESTAMPTZ(6) NULL,
  last_rate DECIMAL(12,2) NULL,
  last_vendor TEXT NULL,
  source TEXT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS store_moves (
  id SERIAL PRIMARY KEY,
  item_id INT NOT NULL REFERENCES store_items(id) ON DELETE RESTRICT,
  move_date DATE NOT NULL,
  -- IN | OUT | ADJ
  direction TEXT NOT NULL,
  qty DECIMAL(14,3) NOT NULL,
  -- ISSUE | PURCHASE | FASTENER_INWARD | RETURN | STOCK_TAKE | OPENING
  kind TEXT NOT NULL,
  machine_id INT NULL,
  card_no TEXT NULL,
  order_id INT NULL,
  vendor_name TEXT NULL,
  invoice_no TEXT NULL,
  rate DECIMAL(12,2) NULL,
  -- fasteners inward: size / grade / lot, test certificate file
  fastener_size TEXT NULL,
  fastener_grade TEXT NULL,
  lot_no TEXT NULL,
  tc_key TEXT NULL,
  issued_to TEXT NULL,
  remarks TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_moves_item_idx ON store_moves(item_id);

CREATE TABLE IF NOT EXISTS complaints (
  id SERIAL PRIMARY KEY,
  complaint_no TEXT NOT NULL UNIQUE,
  raised_date DATE NOT NULL,
  source TEXT NOT NULL,
  party_name TEXT NULL,
  order_id INT NULL,
  subject TEXT NOT NULL,
  details TEXT NULL,
  owner_name TEXT NULL,
  target_date DATE NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  action_taken TEXT NULL,
  closed_date DATE NULL,
  ref_table TEXT NULL,
  ref_id INT NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- backward traceability
CREATE TABLE IF NOT EXISTS rm_purchase_refs (
  id SERIAL PRIMARY KEY,
  old_indent_ref TEXT NOT NULL UNIQUE,
  section_key TEXT NOT NULL,
  length_mm INT NULL,
  qty DECIMAL(14,3) NULL,
  po_no TEXT NULL,
  po_date DATE NULL,
  vendor_name TEXT NULL,
  -- SECTION_LENGTH | SECTION | NONE | MANUAL
  match_how TEXT NOT NULL DEFAULT 'NONE',
  confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  source TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stock_lot_grades (
  id SERIAL PRIMARY KEY,
  -- STORE (rm_store_stock.id) | LOT (rm_receipt_lots.id)
  lot_type TEXT NOT NULL,
  lot_id INT NOT NULL,
  purchase_ref_id INT NULL,
  manual_grade TEXT NULL,
  manual_reason TEXT NULL,
  physical_verification_pending BOOLEAN NOT NULL DEFAULT TRUE,
  verified_take_id INT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE (lot_type, lot_id)
);

CREATE TABLE IF NOT EXISTS stock_takes (
  id SERIAL PRIMARY KEY,
  take_no TEXT NOT NULL UNIQUE,
  take_date DATE NOT NULL,
  -- RM | STORES
  scope TEXT NOT NULL,
  -- OPEN | CLOSED
  status TEXT NOT NULL DEFAULT 'OPEN',
  remarks TEXT NULL,
  created_by_name TEXT NULL,
  closed_by_name TEXT NULL,
  closed_at TIMESTAMPTZ(6) NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS stock_take_lines (
  id SERIAL PRIMARY KEY,
  take_id INT NOT NULL REFERENCES stock_takes(id) ON DELETE CASCADE,
  -- STORE (rm_store_stock) | ITEM (store_items)
  ref_type TEXT NOT NULL,
  ref_id INT NOT NULL,
  label TEXT NOT NULL,
  book_qty DECIMAL(14,3) NOT NULL,
  counted_qty DECIMAL(14,3) NULL,
  kg_per_piece DECIMAL(14,4) NULL,
  remark TEXT NULL,
  counted_by_name TEXT NULL,
  UNIQUE (take_id, ref_type, ref_id)
);

-- ---------------------------------------------------------------- rework tab
CREATE TABLE IF NOT EXISTS rework_items (
  id SERIAL PRIMARY KEY,
  item_no TEXT NOT NULL UNIQUE,
  -- REASSIGN_MODIFY | INTERNAL_NCR | CLIENT_RETURN
  kind TEXT NOT NULL,
  -- order that bears the cost
  order_id INT NOT NULL,
  to_order_id INT NULL,
  ncr_id INT NULL,
  rework_order_id INT NULL,
  mark_no TEXT NULL,
  pieces INT NULL,
  weight_kg DECIMAL(14,3) NULL,
  description TEXT NOT NULL,
  -- OPEN | IN_PROGRESS | DONE | CANCELLED
  status TEXT NOT NULL DEFAULT 'OPEN',
  approved_by_name TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rework_items_order_idx ON rework_items(order_id);
CREATE TABLE IF NOT EXISTS rework_item_costs (
  id SERIAL PRIMARY KEY,
  item_id INT NOT NULL REFERENCES rework_items(id) ON DELETE CASCADE,
  head TEXT NOT NULL,
  cost_date DATE NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  note TEXT NULL,
  deleted_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
