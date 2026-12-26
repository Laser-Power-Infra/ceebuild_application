-- Puja 25-12-2026: the purchase PO is made in our app (detailed instructions), mailed to the supplier from Puja's Laser
-- mailbox; Tally PO made with the SAME PO no. and linked; supplier follow-up steps and supplier score.
CREATE TABLE IF NOT EXISTS purchase_pos (
  id                SERIAL PRIMARY KEY,
  po_no             TEXT NOT NULL UNIQUE,
  indent_id         INTEGER,
  indent_no         TEXT,
  vendor_id         INTEGER,
  vendor_name       TEXT NOT NULL,
  purchaser         TEXT,
  status            TEXT NOT NULL DEFAULT 'DRAFT',
  rate_note         TEXT,
  approval_item_id  INTEGER,
  total_kg          NUMERIC(16, 3),
  total_value       NUMERIC(16, 2),
  delivery_date     DATE,
  delivery_place    TEXT,
  payment_terms     TEXT,
  other_terms       TEXT,
  send_status       TEXT,
  send_note         TEXT,
  sent_at           TIMESTAMPTZ,
  to_email          TEXT,
  thread_id         TEXT,
  message_id        TEXT,
  ack_on            DATE,
  promised_on       DATE,
  tally_voucher_no  TEXT,
  tally_linked_at   TIMESTAMPTZ,
  tally_flagged_at  TIMESTAMPTZ,
  closed_at         TIMESTAMPTZ,
  created_by_name   TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_pos_indent_idx ON purchase_pos (indent_id);
CREATE INDEX IF NOT EXISTS purchase_pos_status_idx ON purchase_pos (status);

CREATE TABLE IF NOT EXISTS purchase_po_lines (
  id              SERIAL PRIMARY KEY,
  po_id           INTEGER NOT NULL REFERENCES purchase_pos (id) ON DELETE CASCADE,
  indent_line_id  INTEGER,
  section_key     TEXT NOT NULL,
  section_label   TEXT,
  length_mm       INTEGER,
  bars            INTEGER,
  kg              NUMERIC(16, 3),
  rate            NUMERIC(10, 2),
  rate_source     TEXT,
  makes           TEXT
);
CREATE INDEX IF NOT EXISTS purchase_po_lines_po_idx ON purchase_po_lines (po_id);

CREATE TABLE IF NOT EXISTS purchase_po_followups (
  id        SERIAL PRIMARY KEY,
  po_id     INTEGER NOT NULL REFERENCES purchase_pos (id) ON DELETE CASCADE,
  step      TEXT NOT NULL,
  day       DATE NOT NULL,
  channel   TEXT,
  status    TEXT NOT NULL,
  note      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (po_id, step, day)
);

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('purchase-po-daily', 'Purchase POs – make, Tally link, supplier follow-up (hourly)', 'SCHEDULED', '10 * * * *', TRUE,
   'Issued indents without our PO get one (rate <= 30 days or steel enquiry; above master band = approval via Arpan); POs mailed from Puja''s Laser mailbox when the switch is on; Tally PO linked by the same PO no. (not in Tally in 2 days = flag to Purchase); supplier follow-up: ack, pre-dispatch, daily late reminder, call by purchaser, escalation via Arpan.',
   'App only', 237)
ON CONFLICT (job_key) DO NOTHING;
