-- Item-wise assembly drawings (AD) from tagged regions of the approved sheets + approval register
-- (Puja Agarwal, mail 01-12-2026, message 8). Additive only.

-- 1 One approved sheet page that has been tagged (drawing_files kind APPROVED, page of the PDF / the image).
CREATE TABLE IF NOT EXISTS assembly_sheets (
  id serial PRIMARY KEY,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  drawing_file_id integer NOT NULL,
  page_no integer NOT NULL DEFAULT 1,
  sheet_label text,
  page_w_pt numeric(10,2),
  page_h_pt numeric(10,2),
  snapshot_s3_key text,
  snapshot_w integer,
  snapshot_h integer,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS assembly_sheets_file_page_key ON assembly_sheets (drawing_file_id, page_no);
CREATE INDEX IF NOT EXISTS assembly_sheets_order_idx ON assembly_sheets (order_id);

-- 2 A dragged box on a sheet: assembly prefix (4P, 8P, LA, LS, FB … free text) or EXCLUDE, x/y/w/h are
--   fractions of the page (0..1, origin top-left), item_nos = approved item nos shown in the box.
CREATE TABLE IF NOT EXISTS assembly_regions (
  id serial PRIMARY KEY,
  sheet_id integer NOT NULL REFERENCES assembly_sheets(id) ON DELETE CASCADE,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  prefix text NOT NULL,
  x numeric(8,6) NOT NULL,
  y numeric(8,6) NOT NULL,
  w numeric(8,6) NOT NULL,
  h numeric(8,6) NOT NULL,
  view_title text,
  item_nos text,
  seq integer NOT NULL DEFAULT 0,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assembly_regions_order_idx ON assembly_regions (order_id, prefix);

-- 3 Part no. on the BOM line (prefix + approved item no., BO-n, JB-n): key for punching, cards,
--   inspection, packing, dispatch. Disclaimer hold = excluded from supply until the client confirms.
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS assembly_prefix text;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS part_no text;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS supply_hold boolean NOT NULL DEFAULT false;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS supply_hold_reason text;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS supply_confirm_ref text;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS supply_confirmed_by text;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS supply_confirmed_at timestamptz;
CREATE INDEX IF NOT EXISTS bom_pieces_order_part_no_idx ON bom_pieces (order_id, part_no);

-- 4 Approval register: every QAP / drawing / AD / other document sent to the client for approval.
CREATE TABLE IF NOT EXISTS approval_register (
  id serial PRIMARY KEY,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  doc_type text NOT NULL,
  doc_no text NOT NULL,
  rev text NOT NULL DEFAULT '0',
  title text,
  sheets integer,
  date_sent date,
  sent_to text,
  sent_cc text,
  mail_thread_link text,
  file_link text,
  file_s3_key text,
  file_name text,
  status text NOT NULL DEFAULT 'Sent',
  approval_ref text,
  approval_date date,
  approved_copy_s3_key text,
  approved_copy_name text,
  client_comments text,
  disclaimer text,
  source text NOT NULL DEFAULT 'MANUAL',
  source_ref text,
  superseded_by_id integer,
  remarks text,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by_name text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS approval_register_doc_key ON approval_register (order_id, doc_type, doc_no, rev);
CREATE INDEX IF NOT EXISTS approval_register_status_idx ON approval_register (status);
CREATE INDEX IF NOT EXISTS approval_register_source_idx ON approval_register (source_ref)
