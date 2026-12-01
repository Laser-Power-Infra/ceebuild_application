-- Vendor master + receipt discrepancy notification (Puja Agarwal, mail 01-12-2026). Additive only.

-- 1 Vendor fields on the party master (suppliers, job workers, galvanisers, transporters)
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS vendor_code text;
CREATE UNIQUE INDEX IF NOT EXISTS party_master_vendor_code_key ON party_master (vendor_code);
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS vendor_types text[] NOT NULL DEFAULT '{}';
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS vendor_status text NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS state text;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS factory_address text;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS contact_person text;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS mobile text;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS whatsapp text;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS email_po text;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS email_quality text;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS items_supplied text;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS payment_terms text;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS tol_plus_min_mm integer;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS tol_plus_max_mm integer;
ALTER TABLE party_master ADD COLUMN IF NOT EXISTS vendor_remarks text;

-- 2 Rate contracts with effective dates
CREATE TABLE IF NOT EXISTS vendor_rate_contracts (
  id serial PRIMARY KEY,
  party_id integer NOT NULL REFERENCES party_master(id) ON DELETE CASCADE,
  item text NOT NULL,
  section_key text,
  rate numeric(12,2) NOT NULL,
  unit text NOT NULL DEFAULT 'Rs/kg',
  basis text,
  effective_from date NOT NULL,
  valid_to date,
  remarks text,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_rate_contracts_party_idx ON vendor_rate_contracts (party_id);

-- 3 Vendor links (old free-text names stay, linked by alias)
ALTER TABLE rm_indent_lines ADD COLUMN IF NOT EXISTS vendor_id integer REFERENCES party_master(id) ON DELETE SET NULL;
ALTER TABLE rm_indent_lines ADD COLUMN IF NOT EXISTS delivery_date date;
ALTER TABLE rm_receipts ADD COLUMN IF NOT EXISTS vendor_id integer REFERENCES party_master(id) ON DELETE SET NULL;
ALTER TABLE rm_receipts ADD COLUMN IF NOT EXISTS vehicle_no text;
ALTER TABLE rm_receipts ADD COLUMN IF NOT EXISTS mill_tc_key text;
ALTER TABLE rm_receipts ADD COLUMN IF NOT EXISTS mill_tc_name text;
ALTER TABLE rm_receipts ADD COLUMN IF NOT EXISTS mill_tc_make text;
ALTER TABLE rm_receipts ADD COLUMN IF NOT EXISTS photos jsonb NOT NULL DEFAULT '[]';
ALTER TABLE rm_receipts ADD COLUMN IF NOT EXISTS invoice_rate numeric(10,2);
ALTER TABLE rm_receipt_lots ADD COLUMN IF NOT EXISTS indent_line_id integer REFERENCES rm_indent_lines(id) ON DELETE SET NULL;
ALTER TABLE galv_challans ADD COLUMN IF NOT EXISTS vendor_id integer REFERENCES party_master(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS rm_receipts_vendor_idx ON rm_receipts (vendor_id);
CREATE INDEX IF NOT EXISTS rm_indent_lines_vendor_idx ON rm_indent_lines (vendor_id);

-- 4 Notification settings (single row). Recipients are data, not code. enabled stays OFF until set.
CREATE TABLE IF NOT EXISTS vendor_notify_settings (
  id integer PRIMARY KEY DEFAULT 1,
  enabled boolean NOT NULL DEFAULT false,
  from_email text,
  purchase_cc text,
  gm_cc text,
  accounts_email text,
  default_tol_plus_min_mm integer NOT NULL DEFAULT 20,
  default_tol_plus_max_mm integer NOT NULL DEFAULT 30,
  qty_tol_pct numeric(6,2) NOT NULL DEFAULT 2,
  underweight_pct numeric(6,2) NOT NULL DEFAULT 2,
  reminder_hours integer NOT NULL DEFAULT 24,
  wa_template text NOT NULL DEFAULT 'material_discrepancy',
  wa_reminder_template text NOT NULL DEFAULT 'material_discrepancy_reminder',
  wa_lang text NOT NULL DEFAULT 'en',
  public_base_url text,
  score_weights jsonb NOT NULL DEFAULT '{"discrepancyPct":0.4,"rejectedLotPct":0.3,"delayDays":20,"delayCapDays":30,"responseHours":10,"responseCapHours":72}',
  updated_by_name text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO vendor_notify_settings (id, enabled, from_email, purchase_cc, gm_cc)
VALUES (1, false, 'info@ceebuildcompany.com', 'purchase3@laserpowerinfra.com, baptu@laserpowerinfra.com', 'puja.agarwal@laserpowerinfra.com')
ON CONFLICT (id) DO NOTHING;

-- 5 Discrepancy notices (one per receipt), their failed checks and every message sent / queued
CREATE TABLE IF NOT EXISTS vendor_notices (
  id serial PRIMARY KEY,
  notice_no text NOT NULL UNIQUE,
  vendor_id integer REFERENCES party_master(id) ON DELETE SET NULL,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  receipt_id integer NOT NULL UNIQUE REFERENCES rm_receipts(id) ON DELETE CASCADE,
  indent_id integer REFERENCES rm_indents(id) ON DELETE SET NULL,
  token text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'OPEN',
  decision text,
  debit_amount numeric(14,2),
  facts jsonb NOT NULL DEFAULT '{}',
  ack_at timestamptz,
  ack_name text,
  vendor_response text,
  vendor_reply text,
  reminders integer NOT NULL DEFAULT 0,
  last_reminder_at timestamptz,
  flagged_at timestamptz,
  outcome text,
  outcome_remarks text,
  outcome_by_name text,
  outcome_at timestamptz,
  debit_note_no text,
  debit_note_key text,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_notices_vendor_idx ON vendor_notices (vendor_id);
CREATE INDEX IF NOT EXISTS vendor_notices_order_idx ON vendor_notices (order_id);

CREATE TABLE IF NOT EXISTS vendor_notice_items (
  id serial PRIMARY KEY,
  notice_id integer NOT NULL REFERENCES vendor_notices(id) ON DELETE CASCADE,
  lot_id integer REFERENCES rm_receipt_lots(id) ON DELETE SET NULL,
  indent_line_id integer REFERENCES rm_indent_lines(id) ON DELETE SET NULL,
  check_code text NOT NULL,
  section_label text,
  ordered_length_mm integer,
  received_length_mm integer,
  ordered_qty numeric(14,3),
  received_qty numeric(14,3),
  ordered_kg numeric(14,3),
  received_kg numeric(14,3),
  discrepancy text NOT NULL,
  decision text NOT NULL,
  debit_amount numeric(14,2),
  detail jsonb
);
CREATE INDEX IF NOT EXISTS vendor_notice_items_notice_idx ON vendor_notice_items (notice_id);

CREATE TABLE IF NOT EXISTS vendor_messages (
  id serial PRIMARY KEY,
  notice_id integer REFERENCES vendor_notices(id) ON DELETE CASCADE,
  vendor_id integer REFERENCES party_master(id) ON DELETE SET NULL,
  channel text NOT NULL,
  kind text NOT NULL,
  to_addr text,
  cc text,
  subject text,
  body text,
  template text,
  status text NOT NULL,
  provider_id text,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS vendor_messages_notice_idx ON vendor_messages (notice_id);
CREATE INDEX IF NOT EXISTS vendor_messages_status_idx ON vendor_messages (status);
