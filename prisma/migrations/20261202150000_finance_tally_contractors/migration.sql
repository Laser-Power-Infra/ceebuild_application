-- Financial module + Tally store + contractor billing master (Puja Agarwal, mails of 01-12-2026). Additive only.

-- 1 Tally store: data as exported from Tally (read-only in the app), from 01-04-2025, keyed by voucher GUID.
--   Never deleted. A voucher re-sent with a higher ALTERID updates its row. Outstanding reports
--   (T10 / T11) are dated snapshots (as_on_date + bill), so history stays.
CREATE TABLE IF NOT EXISTS tl_load_run (
  id serial PRIMARY KEY,
  report_code text NOT NULL,
  source text NOT NULL DEFAULT 'FILE',
  file_name text,
  as_on_date date,
  rows_in integer NOT NULL DEFAULT 0,
  inserted integer NOT NULL DEFAULT 0,
  updated integer NOT NULL DEFAULT 0,
  skipped integer NOT NULL DEFAULT 0,
  rejected integer NOT NULL DEFAULT 0,
  errors jsonb NOT NULL DEFAULT '[]',
  dry_run boolean NOT NULL DEFAULT false,
  by_name text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS tl_load_run_report_idx ON tl_load_run (report_code, started_at);

-- T01 sales vouchers (one row per voucher line)
CREATE TABLE IF NOT EXISTS tl_sales (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  party_name text,
  party_gstin text,
  order_ref text,
  dispatch_ref text,
  item_name text,
  qty numeric(16,3),
  uom text,
  rate numeric(16,4),
  taxable_value numeric(16,2),
  tax_amount numeric(16,2),
  voucher_total numeric(16,2),
  narration text,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_sales_guid_line_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_sales_date_idx ON tl_sales (voucher_date);
CREATE INDEX IF NOT EXISTS tl_sales_vno_idx ON tl_sales (voucher_no);

-- T05 purchase vouchers (RM, bought-out, freight in, testing ...)
CREATE TABLE IF NOT EXISTS tl_purchase (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  party_name text,
  party_gstin text,
  supplier_invoice_no text,
  supplier_invoice_date date,
  order_ref text,
  ledger_name text,
  item_name text,
  qty numeric(16,3),
  uom text,
  rate numeric(16,4),
  amount numeric(16,2),
  godown text,
  narration text,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_purchase_guid_line_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_purchase_date_idx ON tl_purchase (voucher_date);
CREATE INDEX IF NOT EXISTS tl_purchase_ref_idx ON tl_purchase (order_ref);

-- T06 job-work / galvanising charges
CREATE TABLE IF NOT EXISTS tl_jobwork (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  party_name text,
  party_gstin text,
  supplier_invoice_no text,
  challan_no text,
  order_ref text,
  process text,
  item_name text,
  qty_kg numeric(16,3),
  rate numeric(16,4),
  amount numeric(16,2),
  narration text,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_jobwork_guid_line_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_jobwork_challan_idx ON tl_jobwork (challan_no);

-- T09 receipts (one row per bill allocation). No bank account numbers are kept.
CREATE TABLE IF NOT EXISTS tl_receipts (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  party_name text,
  bill_ref text,
  order_ref text,
  amount numeric(16,2),
  tds_amount numeric(16,2),
  retention_amount numeric(16,2),
  mode text,
  narration text,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_receipts_guid_line_key UNIQUE (guid, line_no)
);
CREATE INDEX IF NOT EXISTS tl_receipts_bill_idx ON tl_receipts (bill_ref);

-- T10 receivables (bills outstanding, dated snapshot)
CREATE TABLE IF NOT EXISTS tl_receivables (
  id bigserial PRIMARY KEY,
  as_on_date date NOT NULL,
  party_name text NOT NULL,
  bill_ref text NOT NULL,
  bill_date date,
  due_date date,
  order_ref text,
  bill_amount numeric(16,2),
  pending_amount numeric(16,2),
  retention_amount numeric(16,2),
  credit_days integer,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_receivables_key UNIQUE (as_on_date, party_name, bill_ref)
);

-- T11 payables (bills outstanding, dated snapshot)
CREATE TABLE IF NOT EXISTS tl_payables (
  id bigserial PRIMARY KEY,
  as_on_date date NOT NULL,
  party_name text NOT NULL,
  bill_ref text NOT NULL,
  bill_date date,
  due_date date,
  ledger_group text,
  order_ref text,
  bill_amount numeric(16,2),
  pending_amount numeric(16,2),
  credit_days integer,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_payables_key UNIQUE (as_on_date, party_name, bill_ref)
);

-- T14 stock journal (issues to production / consumption, valued at weighted average)
CREATE TABLE IF NOT EXISTS tl_stock_journal (
  id bigserial PRIMARY KEY,
  guid text NOT NULL,
  line_no integer NOT NULL DEFAULT 0,
  alter_id bigint,
  voucher_no text,
  voucher_date date NOT NULL,
  voucher_type text,
  direction text,
  item_name text,
  godown text,
  order_ref text,
  qty numeric(16,3),
  uom text,
  rate numeric(16,4),
  amount numeric(16,2),
  narration text,
  raw jsonb NOT NULL DEFAULT '{}',
  load_run_id integer REFERENCES tl_load_run(id),
  loaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_stock_journal_guid_line_key UNIQUE (guid, line_no)
);

-- Manual link of a Tally row to an order (when its reference does not match automatically).
CREATE TABLE IF NOT EXISTS tl_order_links (
  id serial PRIMARY KEY,
  tl_table text NOT NULL,
  tl_row_id bigint NOT NULL,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  share numeric(8,4) NOT NULL DEFAULT 1,
  linked_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tl_order_links_key UNIQUE (tl_table, tl_row_id, order_id)
);

-- 2 Contractor billing master (extends the vendor master: vendor type FAB_CONTRACTOR)
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS bill_cycle text;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS agreed_deductions text;

ALTER TABLE vendor_rate_contracts ADD COLUMN IF NOT EXISTS process text;
ALTER TABLE vendor_rate_contracts ADD COLUMN IF NOT EXISTS rate_basis text;
ALTER TABLE vendor_rate_contracts ADD COLUMN IF NOT EXISTS size_from_mm numeric(10,2);
ALTER TABLE vendor_rate_contracts ADD COLUMN IF NOT EXISTS size_to_mm numeric(10,2);

CREATE TABLE IF NOT EXISTS contractor_workers (
  id serial PRIMARY KEY,
  party_id integer NOT NULL REFERENCES party_master(id) ON DELETE CASCADE,
  name text NOT NULL,
  processes text[] NOT NULL DEFAULT '{}',
  machines text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  remarks text,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contractor_workers_party_idx ON contractor_workers (party_id);

CREATE TABLE IF NOT EXISTS vendor_compliance_docs (
  id serial PRIMARY KEY,
  party_id integer NOT NULL REFERENCES party_master(id) ON DELETE CASCADE,
  doc_type text NOT NULL,
  doc_no text,
  valid_from date,
  valid_to date,
  file_key text,
  file_name text,
  remarks text,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_compliance_docs_party_idx ON vendor_compliance_docs (party_id);
