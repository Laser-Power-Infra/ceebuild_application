-- Order set-up / contract review, Drive folders, master production plan, logistics, LD exposure,
-- client credit control, purchase extras (spec 7C + 7D line 150, Puja 01/02-12-2026). Additive only.

-- ---------------------------------------------------------------- settings (key / value, never constants)
CREATE TABLE IF NOT EXISTS exec_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  label TEXT NOT NULL,
  grp TEXT NOT NULL DEFAULT 'General',
  pending_input BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('DELAYED_DAYS', '15', 'Order notified DELAYED to management when forecast delay is at least (days)', 'LD & credit', FALSE),
  ('LD_DEFAULT_RATE_PCT_WEEK', '0.5', 'LD rate % per week used when the clause cannot be read', 'LD & credit', TRUE),
  ('LD_DEFAULT_MAX_PCT', '10', 'LD cap % used when the clause cannot be read', 'LD & credit', TRUE),
  ('DISPATCH_DUES_HOLD_DAYS', '60', 'Dispatch held for approval when client dues are older than (days)', 'LD & credit', TRUE),
  ('REMINDER_DAYS', '0,7,15,30', 'Collection reminders on these days past due', 'LD & credit', FALSE),
  ('ESCALATE_PUJA_DAYS', '30', 'Collection escalated to Puja at (days past due)', 'LD & credit', FALSE),
  ('ESCALATE_MGMT_DAYS', '60', 'Collection escalated to management at (days past due)', 'LD & credit', FALSE),
  ('RATING_A_MAX_DAYS', '45', 'Client rating A when actual payment days are at most', 'LD & credit', TRUE),
  ('RATING_B_MAX_DAYS', '75', 'Client rating B when actual payment days are at most (else C)', 'LD & credit', TRUE),
  ('CREDIT_LIMIT_PROPOSAL_MONTHS', '2', 'Proposed credit limit = average monthly billing x months', 'LD & credit', TRUE),
  ('CREDIT_BACKUP_APPROVER', 'Deepakji', 'Backup approver for over-limit order acceptance', 'LD & credit', FALSE),
  ('OWN_VEHICLE_MAX_TRIPS', '2', 'Own vehicle: maximum trips per day', 'Logistics', FALSE),
  ('QUOTE_TOLERANCE_PCT', '5', 'Transporter quote above the freight master by more than (%) is flagged', 'Logistics', TRUE),
  ('TRACKING_MAIL_AUTO_SEND', 'false', 'Dispatch tracking mails to consignee are sent automatically (false = drafts only)', 'Logistics', FALSE),
  ('DRIVE_FOLDERS_ENABLED', 'false', 'Create order Drive folders through n8n (false = folders listed, not created)', 'Documents', FALSE),
  ('PLAN_WEEKS', '8', 'Master production plan: weeks shown', 'Production plan', FALSE),
  ('CAP_KG_DAY_CUTTING', '5000', 'Capacity kg/day – cutting (used when the machine master has no kg capacity)', 'Production plan', TRUE),
  ('CAP_KG_DAY_PUNCHING', '3000', 'Capacity kg/day – punching / drilling', 'Production plan', TRUE),
  ('CAP_KG_DAY_NOTCHING', '2000', 'Capacity kg/day – notching', 'Production plan', TRUE),
  ('CAP_KG_DAY_BENDING', '1500', 'Capacity kg/day – bending', 'Production plan', TRUE),
  ('CAP_KG_DAY_WELDING', '1000', 'Capacity kg/day – welding', 'Production plan', TRUE),
  ('OVERTIME_HOURS_DAY', '2', 'Overtime hours possible per working day', 'Production plan', TRUE),
  ('OVERTIME_COST_HOUR', '250', 'Overtime cost Rs per machine-hour', 'Production plan', TRUE),
  ('SHIFT_HOURS', '8', 'Hours per shift', 'Production plan', FALSE),
  ('EXTRA_SHIFT_COST', '3500', 'Extra shift cost Rs per shift (operator + helper + power)', 'Production plan', TRUE),
  ('OUTSOURCE_COST_KG', '4', 'Outsourcing cost Rs per kg', 'Production plan', TRUE),
  ('PO_APPROVER', 'Puja', 'Every purchase order is proposed for approval by', 'Purchase', FALSE),
  ('VENDOR_LATE_DAYS', '3', 'Delivery later than promised by more than (days) counts as late', 'Purchase', FALSE)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- order set-up / contract review
CREATE TABLE IF NOT EXISTS contract_standards (
  param_key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  standard_text TEXT NOT NULL,
  rule TEXT NOT NULL DEFAULT 'TEXT',
  sort INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO contract_standards (param_key, label, standard_text, rule, sort) VALUES
  ('priceBasis', 'Price basis', 'FOR destination (freight included in price)', 'TEXT', 10),
  ('freight', 'Freight', 'Included in price, full-truck basis', 'TEXT', 20),
  ('paymentTerms', 'Payment terms', '100% within 45 days of receipt of material (LC / MSME)', 'TEXT', 30),
  ('creditDays', 'Credit days', '45', 'MAX:45', 40),
  ('advancePct', 'Advance %', '0', 'TEXT', 50),
  ('completionDate', 'Delivery / completion', 'As per forecast; minimum 45 days from drawing approval', 'DATE_FORECAST', 60),
  ('deliverySchedule', 'Delivery schedule', 'Lot-wise as per DI', 'TEXT', 70),
  ('ldPenalty', 'LD / penalty', '0.5% per week, maximum 5% of undelivered value', 'LD:0.5:5', 80),
  ('pbgPct', 'PBG %', '10', 'MAX:10', 90),
  ('sdPct', 'SD / retention %', '0', 'MAX:0', 100),
  ('warranty', 'Warranty', '12 months from supply or 18 months from dispatch, whichever earlier', 'TEXT', 110),
  ('inspection', 'Inspection', 'At our works by client / TPIA on 3 working days notice', 'TEXT', 120),
  ('testCertificates', 'Test certificates', 'Mill TC + galvanising test report', 'TEXT', 130),
  ('galvSpec', 'Galvanising spec', 'IS 2629 / IS 4759, 610 g/m2 unless stated', 'TEXT', 140),
  ('drawingRef', 'Drawings', 'Client approved drawings / GTP supplied with PO', 'TEXT', 150)
ON CONFLICT (param_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS order_setup (
  order_id INT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  drawings_need_client_approval BOOLEAN NULL,
  qap_required BOOLEAN NULL,
  inspection_load_mt DECIMAL(12,3) NULL,
  plan_rank INT NULL,
  ld_rate_pct_week DECIMAL(8,3) NULL,
  ld_max_pct DECIMAL(8,3) NULL,
  ld_basis TEXT NULL,
  ld_clause TEXT NULL,
  contract_date DATE NULL,
  review_status TEXT NOT NULL DEFAULT 'DRAFT',
  submitted_at TIMESTAMPTZ NULL,
  submitted_by_name TEXT NULL,
  approved_at TIMESTAMPTZ NULL,
  approved_by_name TEXT NULL,
  approval_remark TEXT NULL,
  letter_s3_key TEXT NULL,
  letter_at TIMESTAMPTZ NULL,
  locked BOOLEAN NOT NULL DEFAULT FALSE,
  locked_at TIMESTAMPTZ NULL,
  locked_by_name TEXT NULL,
  kickoff_at TIMESTAMPTZ NULL,
  kickoff_by_name TEXT NULL,
  kickoff_note TEXT NULL,
  delayed_notified_at TIMESTAMPTZ NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contract_review_rows (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  seq INT NOT NULL DEFAULT 0,
  param_key TEXT NOT NULL,
  label TEXT NOT NULL,
  po_value TEXT NULL,
  standard_value TEXT NULL,
  decision TEXT NULL,
  ai_comment TEXT NULL,
  final_comment TEXT NULL,
  is_other_term BOOLEAN NOT NULL DEFAULT FALSE,
  source TEXT NOT NULL DEFAULT 'AI',
  deleted_at TIMESTAMPTZ NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contract_review_rows_order_idx ON contract_review_rows(order_id);

-- ---------------------------------------------------------------- Drive folders per order (11 fixed)
CREATE TABLE IF NOT EXISTS order_drive_folders (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  folder_key TEXT NOT NULL,
  folder_name TEXT NOT NULL,
  drive_folder_id TEXT NULL,
  drive_url TEXT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  recorded_modified_at TIMESTAMPTZ NULL,
  last_seen_modified_at TIMESTAMPTZ NULL,
  last_modified_by TEXT NULL,
  outside_edit BOOLEAN NOT NULL DEFAULT FALSE,
  outside_edit_ack_by TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (order_id, folder_key)
);

-- ---------------------------------------------------------------- logistics
CREATE TABLE IF NOT EXISTS vehicle_types (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  max_mt DECIMAL(8,3) NOT NULL,
  max_length_m DECIMAL(6,2) NOT NULL,
  own_vehicle BOOLEAN NOT NULL DEFAULT FALSE,
  is_trailer BOOLEAN NOT NULL DEFAULT FALSE,
  pending_input BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort INT NOT NULL DEFAULT 0
);
INSERT INTO vehicle_types (code, label, max_mt, max_length_m, own_vehicle, pending_input, sort) VALUES
  ('OWN-1.5MT', 'Own vehicle 1.5 MT', 1.5, 2.6, TRUE, TRUE, 10),
  ('TRUCK-2.5MT', 'Pick-up / 407 (2.5 MT)', 2.5, 3.0, FALSE, TRUE, 20),
  ('TRUCK-6MT', 'LCV 14-17 ft (6 MT)', 6, 5.2, FALSE, TRUE, 30),
  ('TRUCK-9MT', 'Truck 19-20 ft (9 MT)', 9, 6.1, FALSE, TRUE, 40),
  ('TRUCK-16MT', 'Truck 22-24 ft (16 MT)', 16, 7.3, FALSE, TRUE, 50),
  ('TRUCK-21MT', 'Truck 32 ft (21 MT)', 21, 9.7, FALSE, TRUE, 60),
  ('TRUCK-25MT', 'Truck 32 ft MXL (25 MT)', 25, 9.7, FALSE, TRUE, 70)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS vehicle_indents (
  id SERIAL PRIMARY KEY,
  indent_no TEXT NOT NULL UNIQUE,
  movement_type TEXT NOT NULL,
  order_id INT NULL REFERENCES orders(id) ON DELETE SET NULL,
  dispatch_id INT NULL REFERENCES dispatches(id) ON DELETE SET NULL,
  from_place TEXT NULL,
  to_place TEXT NULL,
  to_state TEXT NULL,
  weight_mt DECIMAL(10,3) NOT NULL,
  longest_m DECIMAL(6,2) NOT NULL,
  packages INT NULL,
  vehicle_type TEXT NULL,
  own_vehicle BOOLEAN NOT NULL DEFAULT FALSE,
  required_date DATE NULL,
  trip_date DATE NULL,
  status TEXT NOT NULL DEFAULT 'REQUESTED',
  transporter TEXT NULL,
  vehicle_no TEXT NULL,
  driver_name TEXT NULL,
  driver_phone TEXT NULL,
  lr_no TEXT NULL,
  approved_quote_id INT NULL,
  approved_amount DECIMAL(14,2) NULL,
  approved_by_name TEXT NULL,
  approved_at TIMESTAMPTZ NULL,
  remarks TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS vehicle_indents_order_idx ON vehicle_indents(order_id);
CREATE INDEX IF NOT EXISTS vehicle_indents_trip_idx ON vehicle_indents(trip_date);

CREATE TABLE IF NOT EXISTS transporter_quotes (
  id SERIAL PRIMARY KEY,
  vehicle_indent_id INT NOT NULL REFERENCES vehicle_indents(id) ON DELETE CASCADE,
  transporter TEXT NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  master_amount DECIMAL(14,2) NULL,
  master_source TEXT NULL,
  status TEXT NOT NULL DEFAULT 'QUOTED',
  remarks TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS transporter_quotes_indent_idx ON transporter_quotes(vehicle_indent_id);

CREATE TABLE IF NOT EXISTS dispatch_tracking (
  id SERIAL PRIMARY KEY,
  dispatch_id INT NOT NULL UNIQUE REFERENCES dispatches(id) ON DELETE CASCADE,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  consignee_name TEXT NULL,
  consignee_email TEXT NULL,
  transporter TEXT NULL,
  vehicle_no TEXT NULL,
  driver_name TEXT NULL,
  driver_phone TEXT NULL,
  lr_no TEXT NULL,
  invoice_no TEXT NULL,
  eway_no TEXT NULL,
  packages_invoice INT NULL,
  packages_challan INT NULL,
  packages_lr INT NULL,
  packages_eway INT NULL,
  eta DATE NULL,
  status TEXT NOT NULL DEFAULT 'IN_TRANSIT',
  delivered_on DATE NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dispatch_tracking_updates (
  id SERIAL PRIMARY KEY,
  tracking_id INT NOT NULL REFERENCES dispatch_tracking(id) ON DELETE CASCADE,
  update_date DATE NOT NULL,
  location TEXT NULL,
  note TEXT NULL,
  eta DATE NULL,
  mail_status TEXT NOT NULL DEFAULT 'DRAFT',
  mail_subject TEXT NULL,
  mail_body TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dispatch_tracking_updates_idx ON dispatch_tracking_updates(tracking_id);

CREATE TABLE IF NOT EXISTS packing_bundle_ticks (
  packing_list_line_id INT PRIMARY KEY REFERENCES packing_list_lines(id) ON DELETE CASCADE,
  ticked BOOLEAN NOT NULL DEFAULT TRUE,
  ticked_by_name TEXT NULL,
  ticked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- LD exposure + client credit
CREATE TABLE IF NOT EXISTS ld_events (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  event_date DATE NOT NULL,
  reason TEXT NULL,
  client_caused BOOLEAN NOT NULL DEFAULT FALSE,
  days INT NULL,
  evidence TEXT NULL,
  amount DECIMAL(16,2) NULL,
  letter_text TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS ld_events_order_idx ON ld_events(order_id);

CREATE TABLE IF NOT EXISTS client_credit (
  party_key TEXT PRIMARY KEY,
  party_name TEXT NOT NULL,
  credit_limit DECIMAL(16,2) NULL,
  rating_override TEXT NULL,
  remarks TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS credit_checks (
  id SERIAL PRIMARY KEY,
  stage TEXT NOT NULL,
  party_key TEXT NOT NULL,
  party_name TEXT NULL,
  order_id INT NULL REFERENCES orders(id) ON DELETE SET NULL,
  dispatch_id INT NULL REFERENCES dispatches(id) ON DELETE SET NULL,
  amount DECIMAL(16,2) NULL,
  outstanding DECIMAL(16,2) NULL,
  overdue_old DECIMAL(16,2) NULL,
  credit_limit DECIMAL(16,2) NULL,
  rating TEXT NULL,
  result TEXT NOT NULL,
  reasons TEXT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  decided_by_name TEXT NULL,
  decided_at TIMESTAMPTZ NULL,
  remark TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS credit_checks_status_idx ON credit_checks(status);

CREATE TABLE IF NOT EXISTS collection_reminders (
  id SERIAL PRIMARY KEY,
  invoice_id INT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  due_on DATE NOT NULL,
  escalate_to TEXT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  note TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_by_name TEXT NULL,
  done_at TIMESTAMPTZ NULL,
  UNIQUE (invoice_id, stage)
);

-- ---------------------------------------------------------------- purchase extras
CREATE TABLE IF NOT EXISTS purchase_checklist_items (
  id SERIAL PRIMARY KEY,
  item_type TEXT NOT NULL,
  seq INT NOT NULL DEFAULT 0,
  check_text TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (item_type, check_text)
);
INSERT INTO purchase_checklist_items (item_type, seq, check_text) VALUES
  ('RM', 1, 'Section, grade and lengths match the issued indent (no negative tolerance; +20 to +30 mm)'),
  ('RM', 2, 'Mill TC required with every lot; standard makes as per IS 2062'),
  ('RM', 3, 'Rate checked against the RM rate of the day / rate contract'),
  ('RM', 4, 'Bundling and spacers as per supply conditions'),
  ('RM', 5, 'Indent sent without client / party names'),
  ('FASTENER', 1, 'Grade, size and finish (HDG / black) as per BOM'),
  ('FASTENER', 2, 'Rate vs last purchase / Fasteners India small-lot rate'),
  ('FASTENER', 3, 'Test certificate required'),
  ('CONSUMABLE', 1, 'Rate vs last purchase'),
  ('CONSUMABLE', 2, 'Stock on hand checked before ordering'),
  ('TOOLING', 1, 'Specification and machine fit confirmed by production'),
  ('TOOLING', 2, 'Rate vs last purchase / two quotes'),
  ('SPARE', 1, 'Machine and part no. confirmed; old part to be returned'),
  ('SPARE', 2, 'Rate vs last purchase'),
  ('CAPITAL', 1, 'Three quotes compared'),
  ('CAPITAL', 2, 'Warranty, installation and payment terms agreed'),
  ('CAPITAL', 3, 'Budget approval by management'),
  ('EARTHING', 1, 'Pipe class / size as per IS 1239 Pt 1, GI as specified'),
  ('EARTHING', 2, 'Rate vs last purchase'),
  ('SERVICE', 1, 'Scope and rate contract agreed in writing'),
  ('SERVICE', 2, 'Vendor approved with statutory documents')
ON CONFLICT (item_type, check_text) DO NOTHING;

CREATE TABLE IF NOT EXISTS purchase_proposals (
  id SERIAL PRIMARY KEY,
  proposal_no TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  item_type TEXT NOT NULL,
  vendor_name TEXT NOT NULL,
  vendor_party_id INT NULL,
  order_id INT NULL REFERENCES orders(id) ON DELETE SET NULL,
  rm_indent_id INT NULL REFERENCES rm_indents(id) ON DELETE SET NULL,
  items TEXT NOT NULL,
  qty_text TEXT NULL,
  value DECIMAL(16,2) NULL,
  checklist JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PROPOSED',
  promised_date DATE NULL,
  received_date DATE NULL,
  rejected_pct DECIMAL(8,3) NULL,
  approved_by_name TEXT NULL,
  approved_at TIMESTAMPTZ NULL,
  remark TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS purchase_proposals_status_idx ON purchase_proposals(status);

CREATE TABLE IF NOT EXISTS purchase_followups (
  id SERIAL PRIMARY KEY,
  proposal_id INT NOT NULL REFERENCES purchase_proposals(id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  next_date DATE NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_followups_idx ON purchase_followups(proposal_id);
