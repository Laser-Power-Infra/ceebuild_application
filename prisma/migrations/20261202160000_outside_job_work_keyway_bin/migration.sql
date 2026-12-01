-- Outside job-work card (threading at G.M. Dalui, Puja 01-12-2026) and the square bar keyway bin.
-- Additive only.

-- Process master: default party / contact, check wording, lead days. KEYWAY_BIN = the square bar bin's party.
CREATE TABLE IF NOT EXISTS outside_processes (
  code             text PRIMARY KEY,
  label            text NOT NULL,
  check_label      text NOT NULL,
  default_party_id int NULL,
  default_contact  text NULL,
  lead_days        int NOT NULL DEFAULT 3,
  active           boolean NOT NULL DEFAULT true,
  updated_by_name  text NULL,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- Per mark override of the automatic detection (needed true / false) with the thread data.
CREATE TABLE IF NOT EXISTS mark_outside_process (
  id               serial PRIMARY KEY,
  order_id         int NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  mark_no          text NOT NULL,
  process          text NOT NULL DEFAULT 'THREADING',
  needed           boolean NOT NULL,
  thread_size      text NULL,
  thread_pitch_mm  numeric(6,2) NULL,
  thread_length_mm int NULL,
  note             text NULL,
  set_by_name      text NULL,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mark_outside_process_key ON mark_outside_process (order_id, upper(mark_no), process);

CREATE TABLE IF NOT EXISTS outside_job_cards (
  id                   serial PRIMARY KEY,
  card_no              text NOT NULL UNIQUE,
  process              text NOT NULL DEFAULT 'THREADING',
  party_id             int NULL,
  party_name           text NOT NULL,
  contact_person       text NULL,
  order_id             int NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  po_number            text NOT NULL,
  mark_no              text NOT NULL,
  bom_piece_id         int NULL,
  plan_card_line_id    int NULL,
  prod_card_no         text NULL,
  part_drawing_file_id int NULL,
  section_key          text NULL,
  section_label        text NULL,
  cut_length_mm        int NULL,
  unit_wt_kg           numeric(14,3) NULL,
  thread_size          text NULL,
  thread_pitch_mm      numeric(6,2) NULL,
  thread_length_mm     int NULL,
  qty                  int NOT NULL,
  required_by          date NULL,
  status               text NOT NULL DEFAULT 'OPEN',
  remarks              text NULL,
  created_by_name      text NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  closed_at            timestamptz NULL,
  close_note           text NULL
);
CREATE INDEX IF NOT EXISTS outside_job_cards_order_mark_idx ON outside_job_cards (order_id, mark_no);
CREATE INDEX IF NOT EXISTS outside_job_cards_line_idx ON outside_job_cards (plan_card_line_id);

CREATE TABLE IF NOT EXISTS outside_challans (
  id              serial PRIMARY KEY,
  challan_no      text NOT NULL UNIQUE,
  kind            text NOT NULL DEFAULT 'JOB_WORK',
  direction       text NOT NULL,
  party_id        int NULL,
  party_name      text NOT NULL,
  party_ref       text NULL,
  challan_date    date NOT NULL,
  vehicle_no      text NULL,
  remarks         text NULL,
  created_by_name text NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS outside_challan_lines (
  id              serial PRIMARY KEY,
  challan_id      int NOT NULL REFERENCES outside_challans(id) ON DELETE CASCADE,
  card_id         int NULL REFERENCES outside_job_cards(id) ON DELETE RESTRICT,
  section_key     text NULL,
  section_label   text NULL,
  length_mm       int NULL,
  qty             int NOT NULL,
  weight_kg       numeric(14,3) NULL,
  qty_rejected    int NOT NULL DEFAULT 0,
  check_ok        boolean NULL,
  checked_by_name text NULL,
  checked_at      timestamptz NULL,
  check_note      text NULL
);
CREATE INDEX IF NOT EXISTS outside_challan_lines_card_idx ON outside_challan_lines (card_id);

CREATE TABLE IF NOT EXISTS keyway_bin_moves (
  id              serial PRIMARY KEY,
  direction       text NOT NULL,
  section_key     text NOT NULL,
  section_label   text NULL,
  length_mm       int NULL,
  pieces          int NOT NULL,
  weight_kg       numeric(14,3) NULL,
  source          text NOT NULL,
  ref             text NULL,
  challan_id      int NULL REFERENCES outside_challans(id) ON DELETE SET NULL,
  created_by_name text NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS keyway_bin_moves_section_idx ON keyway_bin_moves (section_key);

ALTER TABLE production_card_line ADD COLUMN IF NOT EXISTS outside_process text NULL;

-- G.M. Dalui unit (job worker, contact Wasim) if not in the vendor master yet.
INSERT INTO party_master (name, party_key, party_types, vendor_types, contact_person, vendor_remarks, source)
SELECT 'G.M. Dalui', 'GMDALUI', ARRAY['Job work'], ARRAY['JOB_WORKER'], 'Wasim', 'Threading of foundation bolts / stay rods / eye bolts, square bar pieces for keyways (Puja 01-12-2026)', 'M14_OUTSIDE_JOB'
WHERE NOT EXISTS (SELECT 1 FROM party_master WHERE party_key = 'GMDALUI' OR name ILIKE '%dalui%');

INSERT INTO outside_processes (code, label, check_label, default_party_id, default_contact, lead_days)
SELECT 'THREADING', 'Threading', 'Thread fit checked (nut runs freely)', (SELECT id FROM party_master WHERE party_key = 'GMDALUI' OR name ILIKE '%dalui%' ORDER BY id LIMIT 1), 'Wasim', 3
WHERE NOT EXISTS (SELECT 1 FROM outside_processes WHERE code = 'THREADING');

INSERT INTO outside_processes (code, label, check_label, default_party_id, default_contact, lead_days)
SELECT 'ANNEALING', 'Annealing', 'Counted and checked (no cracks / distortion)', NULL, NULL, 3
WHERE NOT EXISTS (SELECT 1 FROM outside_processes WHERE code = 'ANNEALING');

INSERT INTO outside_processes (code, label, check_label, default_party_id, default_contact, lead_days)
SELECT 'OTHER', 'Other job work', 'Counted and checked as per drawing', NULL, NULL, 3
WHERE NOT EXISTS (SELECT 1 FROM outside_processes WHERE code = 'OTHER');

INSERT INTO outside_processes (code, label, check_label, default_party_id, default_contact, lead_days)
SELECT 'KEYWAY_BIN', 'Square bar – keyway (G.M. Dalui)', 'Counted', (SELECT id FROM party_master WHERE party_key = 'GMDALUI' OR name ILIKE '%dalui%' ORDER BY id LIMIT 1), 'Wasim', 0
WHERE NOT EXISTS (SELECT 1 FROM outside_processes WHERE code = 'KEYWAY_BIN')
