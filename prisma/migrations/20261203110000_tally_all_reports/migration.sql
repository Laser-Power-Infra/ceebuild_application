-- Tally: all 18 reports in the app (02-12-2026 r2). Additive only. Before this the app held 7 of Puja's 18
-- reports (app T01 sales, T05 purchase, T06 job work, T09, T10, T11, T14). These are the other 11 (+ the PO / SO
-- outstanding views of T02 / T08 as dated snapshots T02O / T08O), loaded as-is from the Tally sync DB
-- (ceebuild_tally.db) by scripts/tally_from_sqlite.ts through src/modules/finance/server/tallyImport.ts:
-- vouchers by GUID + line (from 01-04-2025, never deleted), snapshots by as-on date, masters by name.
-- No bank details anywhere (ledger master keeps GSTIN / PAN only).

-- T02 (Puja's T02) Purchase order lines <- sync DB tl_po_lines
CREATE TABLE IF NOT EXISTS tl_po_lines (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  narration text,
  party_name text,
  order_ref text,
  item_name text,
  godown text,
  qty numeric(16,3),
  uom text,
  weight_kg numeric(16,3),
  rate numeric(16,4),
  amount numeric(16,2),
  due_date date,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_po_lines_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_po_lines_date_idx ON tl_po_lines (voucher_date);
CREATE INDEX IF NOT EXISTS tl_po_lines_ref_idx ON tl_po_lines (order_ref);

-- T02O (Puja's T02) Purchase order outstanding <- sync DB tl_po_outstanding
CREATE TABLE IF NOT EXISTS tl_po_outstanding (
  id bigserial PRIMARY KEY,
  as_on_date date NOT NULL,
  order_no text NOT NULL,
  order_date date,
  party_name text NOT NULL,
  item_name text NOT NULL,
  uom text,
  rate numeric(16,4),
  due_date date,
  ordered_qty numeric(16,3),
  received_qty numeric(16,3),
  pending_qty numeric(16,3),
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_po_outstanding_key UNIQUE (as_on_date, order_no, party_name, item_name)
);

-- T03 (Puja's T03) Receipt notes (GRN) <- sync DB tl_grn
CREATE TABLE IF NOT EXISTS tl_grn (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  narration text,
  party_name text,
  order_ref text,
  challan_no text,
  vehicle_no text,
  item_name text,
  godown text,
  qty numeric(16,3),
  uom text,
  weight_kg numeric(16,3),
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_grn_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_grn_date_idx ON tl_grn (voucher_date);
CREATE INDEX IF NOT EXISTS tl_grn_ref_idx ON tl_grn (order_ref);

-- T04 (Puja's T04) Debit / credit notes <- sync DB tl_dr_cr_notes
CREATE TABLE IF NOT EXISTS tl_dr_cr_notes (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  narration text,
  note_type text,
  party_name text,
  party_side text,
  against_ref text,
  item_name text,
  qty numeric(16,3),
  uom text,
  rate numeric(16,4),
  amount numeric(16,2),
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_dr_cr_notes_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_dr_cr_notes_date_idx ON tl_dr_cr_notes (voucher_date);

-- T07 (Puja's T07) Delivery notes <- sync DB tl_delivery_note
CREATE TABLE IF NOT EXISTS tl_delivery_note (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  narration text,
  party_name text,
  order_ref text,
  vehicle_no text,
  item_name text,
  godown text,
  qty numeric(16,3),
  uom text,
  weight_kg numeric(16,3),
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_delivery_note_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_delivery_note_date_idx ON tl_delivery_note (voucher_date);
CREATE INDEX IF NOT EXISTS tl_delivery_note_ref_idx ON tl_delivery_note (order_ref);

-- T08 (Puja's T08) Sales order lines <- sync DB tl_so_lines
CREATE TABLE IF NOT EXISTS tl_so_lines (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  narration text,
  party_name text,
  order_ref text,
  item_name text,
  qty numeric(16,3),
  uom text,
  weight_kg numeric(16,3),
  rate numeric(16,4),
  amount numeric(16,2),
  due_date date,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_so_lines_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_so_lines_date_idx ON tl_so_lines (voucher_date);
CREATE INDEX IF NOT EXISTS tl_so_lines_ref_idx ON tl_so_lines (order_ref);

-- T08O (Puja's T08) Sales order outstanding <- sync DB tl_so_outstanding
CREATE TABLE IF NOT EXISTS tl_so_outstanding (
  id bigserial PRIMARY KEY,
  as_on_date date NOT NULL,
  order_no text NOT NULL,
  order_date date,
  party_name text NOT NULL,
  item_name text NOT NULL,
  uom text,
  due_date date,
  ordered_qty numeric(16,3),
  dispatched_qty numeric(16,3),
  pending_qty numeric(16,3),
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_so_outstanding_key UNIQUE (as_on_date, order_no, party_name, item_name)
);

-- T12 (Puja's T12) Job-work material movement <- sync DB tl_jobwork_movement
CREATE TABLE IF NOT EXISTS tl_jobwork_movement (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  narration text,
  direction text,
  party_name text,
  process text,
  challan_no text,
  order_ref text,
  item_name text,
  qty numeric(16,3),
  uom text,
  weight_kg numeric(16,3),
  godown_from text,
  godown_to text,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_jobwork_movement_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_jobwork_movement_date_idx ON tl_jobwork_movement (voucher_date);
CREATE INDEX IF NOT EXISTS tl_jobwork_movement_ref_idx ON tl_jobwork_movement (order_ref);

-- T13 (Puja's T13) Stock summary (book stock, qty only) <- sync DB tl_stock
CREATE TABLE IF NOT EXISTS tl_stock (
  id bigserial PRIMARY KEY,
  as_on_date date NOT NULL,
  godown text NOT NULL,
  stock_group text,
  item_name text NOT NULL,
  opening_qty numeric(16,3),
  inward_qty numeric(16,3),
  outward_qty numeric(16,3),
  closing_qty numeric(16,3),
  uom text,
  closing_weight_kg numeric(16,3),
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_stock_key UNIQUE (as_on_date, godown, item_name)
);

-- T15 (Puja's T15) Scrap sales <- sync DB tl_scrap_sales
CREATE TABLE IF NOT EXISTS tl_scrap_sales (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  narration text,
  party_name text,
  item_name text,
  qty numeric(16,3),
  uom text,
  weight_kg numeric(16,3),
  rate numeric(16,4),
  amount numeric(16,2),
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_scrap_sales_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_scrap_sales_date_idx ON tl_scrap_sales (voucher_date);

-- T16 (Puja's T16) Ledger master (parties, no bank details) <- sync DB tl_ledger_master
CREATE TABLE IF NOT EXISTS tl_ledger_master (
  id bigserial PRIMARY KEY,
  ledger_name text NOT NULL,
  guid text,
  alias text,
  group_name text,
  primary_group text,
  gstin text,
  pan text,
  state text,
  address text,
  contact_person text,
  phone text,
  email text,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_ledger_master_key UNIQUE (ledger_name)
);

-- T17 (Puja's T17) Stock item master <- sync DB tl_stock_item_master
CREATE TABLE IF NOT EXISTS tl_stock_item_master (
  id bigserial PRIMARY KEY,
  item_name text NOT NULL,
  guid text,
  alias text,
  stock_group text,
  category text,
  uom text,
  alt_uom text,
  conversion numeric(16,3),
  hsn text,
  gst_rate numeric(16,4),
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_stock_item_master_key UNIQUE (item_name)
);

-- T18 (Puja's T18) E-way bills / e-invoices <- sync DB tl_eway
CREATE TABLE IF NOT EXISTS tl_eway (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  narration text,
  party_name text,
  eway_bill_no text,
  eway_bill_date date,
  vehicle_no text,
  transporter text,
  distance_km numeric(16,3),
  irn text,
  ack_no text,
  ack_date date,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_eway_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_eway_date_idx ON tl_eway (voucher_date);
CREATE INDEX IF NOT EXISTS tl_stock_item_idx ON tl_stock (item_name);
CREATE INDEX IF NOT EXISTS tl_eway_vno_idx ON tl_eway (voucher_no);

-- Why a report is empty / partial (shown on /finance/tally-coverage). 'ALL' = applies to every voucher report.
CREATE TABLE IF NOT EXISTS tl_report_notes (
  report_code text PRIMARY KEY,
  note text NOT NULL,
  not_used_in_tally boolean NOT NULL DEFAULT false,
  updated_by_name text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO tl_report_notes (report_code, note, not_used_in_tally, updated_by_name) VALUES
  ('ALL', 'Tally (Ceebuild Company (Dhulagarh)) returned no vouchers for 01-04-2025 â€“ 31-03-2026 in the full sync of 02-12-2026: every voucher report starts 01-04-2026. FY 2025-26 has to come from the earlier Tally company / data.', false, 'migration 02-12-2026'),
  ('T03', 'GRN 0 rows: Receipt Notes are not used in Tally â€“ purchases are booked directly as Purchase vouchers (app T05), so received qty comes from the purchase register.', true, 'migration 02-12-2026'),
  ('T12', 'Job-work movement 0 rows: no Material Out / Material In / Job Work Order vouchers in Tally â€“ material sent to job workers is tracked in the app (galvanising / outside job-work challans).', true, 'migration 02-12-2026')
ON CONFLICT (report_code) DO NOTHING;
