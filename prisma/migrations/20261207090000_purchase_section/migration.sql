-- Purchase section (Puja 05-12-2026): indent lines in three groups (standard 6 m bars, differential lengths, non-RM /
-- bought-out), Tally PO no. recorded against indent lines, PO annexure sent to the supplier instead of the Tally PO,
-- enquiries to every vendor at once, quotes + comparative statement + target price, alternate size for Admin approval,
-- close / short-close of purchase lines (auto within Puja's rules, else Admin), pending as on date, delivery follow-up.
-- NEW TABLES ONLY: no column is added to a table the rest of the app reads (rm_indent_lines, plan_settings …), so the
-- app keeps working when the code is deployed before this migration; only the Purchase section waits for it.

-- ---------------------------------------------------------------- settings (one row, id = 1; never constants)
CREATE TABLE IF NOT EXISTS purchase_settings (
  id                   INT PRIMARY KEY DEFAULT 1,
  close_tol_pct        NUMERIC(5,2) NOT NULL DEFAULT 2,  -- balance within this % of ordered = auto close
  enquiry_reply_days   INT NOT NULL DEFAULT 3,
  followup_days        INT NOT NULL DEFAULT 2,           -- follow-up due after this many days without news
  updated_by_name      TEXT,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT purchase_settings_one_row CHECK (id = 1)
);
INSERT INTO purchase_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------- non-RM (bought-out) indent lines
-- BOM lines whose Category is "Bought-out" (foundation bolts, fasteners …) are never in the RM bar indent
-- (src/lib/bom/checks.ts isBoughtOut); they are listed here (synced from the latest BOM) so the purchaser orders them.
CREATE TABLE IF NOT EXISTS bo_indent_lines (
  id              SERIAL PRIMARY KEY,
  order_id        INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  bom_upload_id   INT NOT NULL,
  bom_piece_id    INT NOT NULL UNIQUE,
  mark_no         TEXT,
  part_no         TEXT,
  description     TEXT NOT NULL,
  spec            TEXT,
  qty             NUMERIC(14,3) NOT NULL DEFAULT 0,
  unit            TEXT NOT NULL DEFAULT 'Nos',
  wt_kg           NUMERIC(16,3),
  superseded      BOOLEAN NOT NULL DEFAULT FALSE, -- BOM changed: line no longer in the latest BOM
  vendor_id       INT,
  ordered_to_name TEXT,
  order_ref       TEXT,                           -- Tally PO no.
  order_date      DATE,
  order_rate      NUMERIC(12,2),
  rate_unit       TEXT,                           -- NOS | KG | SET
  order_qty       NUMERIC(14,3),
  delivery_date   DATE,
  ordered_by_name TEXT,
  ordered_at      TIMESTAMPTZ,
  received_qty    NUMERIC(14,3) NOT NULL DEFAULT 0,
  received_note   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bo_indent_lines_order_idx ON bo_indent_lines (order_id);

-- ---------------------------------------------------------------- purchase state of a line (RM or BO)
CREATE TABLE IF NOT EXISTS purchase_line_state (
  id                  SERIAL PRIMARY KEY,
  src                 TEXT NOT NULL,          -- RM = rm_indent_lines.id | BO = bo_indent_lines.id
  line_id             INT NOT NULL,
  annexure_id         INT,
  purchase_status     TEXT,                   -- NULL = open | CLOSED | SHORT_CLOSED | CANCELLED
  close_qty           NUMERIC(16,3),          -- balance written off (kg for RM, qty for BO)
  close_reason        TEXT,
  close_basis         TEXT,                   -- 'Auto - within Puja rules' | 'Admin approved'
  closed_by_name      TEXT,
  closed_at           TIMESTAMPTZ,
  close_req_status    TEXT,                   -- CLOSED | SHORT_CLOSED (asked by the purchaser, waits for Admin)
  close_req_reason    TEXT,
  close_req_by_name   TEXT,
  close_req_at        TIMESTAMPTZ,
  alt_section_key     TEXT,
  alt_section_label   TEXT,
  alt_kg_per_m        NUMERIC(10,3),
  alt_status          TEXT,                   -- PROPOSED | APPROVED | REJECTED
  alt_reason          TEXT,
  alt_by_name         TEXT,
  alt_at              TIMESTAMPTZ,
  alt_decided_by_name TEXT,
  alt_decided_at      TIMESTAMPTZ,
  alt_remark          TEXT,
  alt_old_section     TEXT,                   -- section of the line before the approved change
  UNIQUE (src, line_id)
);
CREATE INDEX IF NOT EXISTS purchase_line_state_annexure_idx ON purchase_line_state (annexure_id);

-- ---------------------------------------------------------------- PO annexure (one per supplier + Tally PO)
CREATE TABLE IF NOT EXISTS purchase_annexures (
  id              SERIAL PRIMARY KEY,
  annexure_no     TEXT NOT NULL UNIQUE,
  vendor_id       INT NOT NULL,
  tally_po_no     TEXT NOT NULL,
  tally_po_date   DATE,
  delivery_date   DATE,
  terms           TEXT,
  lines           JSONB NOT NULL DEFAULT '[]',
  total_kg        NUMERIC(16,3),
  total_value     NUMERIC(16,2),
  pdf_s3_key      TEXT,
  status          TEXT NOT NULL DEFAULT 'DRAFT', -- DRAFT | SENT | CANCELLED
  send_status     TEXT,                          -- SENT | BLOCKED | NO_ADDRESS | FAILED
  send_error      TEXT,
  sent_at         TIMESTAMPTZ,
  sent_by_name    TEXT,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_annexures_vendor_idx ON purchase_annexures (vendor_id);
CREATE INDEX IF NOT EXISTS purchase_annexures_po_idx ON purchase_annexures (tally_po_no);

-- ---------------------------------------------------------------- enquiries to vendors + quotes
CREATE TABLE IF NOT EXISTS purchase_enquiries (
  id              SERIAL PRIMARY KEY,
  enquiry_no      TEXT NOT NULL UNIQUE,
  reply_by        DATE,
  note            TEXT,
  status          TEXT NOT NULL DEFAULT 'OPEN', -- OPEN | CLOSED
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS purchase_enquiry_lines (
  id          SERIAL PRIMARY KEY,
  enquiry_id  INT NOT NULL REFERENCES purchase_enquiries(id) ON DELETE CASCADE,
  src         TEXT NOT NULL,          -- RM | BO
  line_id     INT NOT NULL,
  item        TEXT NOT NULL,          -- section / description as sent (no client names)
  section_key TEXT,
  length_mm   INT,
  qty_nos     NUMERIC(14,3),
  qty_kg      NUMERIC(16,3),
  unit        TEXT
);
CREATE INDEX IF NOT EXISTS purchase_enquiry_lines_enq_idx ON purchase_enquiry_lines (enquiry_id);
CREATE INDEX IF NOT EXISTS purchase_enquiry_lines_line_idx ON purchase_enquiry_lines (src, line_id);
CREATE TABLE IF NOT EXISTS purchase_enquiry_vendors (
  id          SERIAL PRIMARY KEY,
  enquiry_id  INT NOT NULL REFERENCES purchase_enquiries(id) ON DELETE CASCADE,
  vendor_id   INT NOT NULL,
  send_status TEXT,                   -- SENT | BLOCKED | NO_ADDRESS | FAILED
  send_error  TEXT,
  sent_at     TIMESTAMPTZ,
  UNIQUE (enquiry_id, vendor_id)
);
CREATE TABLE IF NOT EXISTS purchase_quotes (
  id               SERIAL PRIMARY KEY,
  enquiry_line_id  INT NOT NULL REFERENCES purchase_enquiry_lines(id) ON DELETE CASCADE,
  vendor_id        INT NOT NULL,
  rate             NUMERIC(12,2) NOT NULL,
  rate_unit        TEXT NOT NULL DEFAULT 'KG', -- KG | NOS | SET
  delivery_days    INT,
  valid_till       DATE,
  remarks          TEXT,
  entered_by_name  TEXT,
  entered_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (enquiry_line_id, vendor_id)
);

-- ---------------------------------------------------------------- delivery follow-up (per Tally PO, or per line)
CREATE TABLE IF NOT EXISTS purchase_line_followups (
  id             SERIAL PRIMARY KEY,
  tally_po_no    TEXT,
  src            TEXT,
  line_id        INT,
  promised_date  DATE,
  next_date      DATE,
  note           TEXT NOT NULL,
  by_name        TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_line_followups_po_idx ON purchase_line_followups (tally_po_no);
CREATE INDEX IF NOT EXISTS purchase_line_followups_line_idx ON purchase_line_followups (src, line_id);
