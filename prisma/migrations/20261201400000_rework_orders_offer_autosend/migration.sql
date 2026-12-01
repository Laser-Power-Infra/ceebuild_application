-- Rework order (Puja Agarwal, GM, 30-11-2026) and automatic offer sending (Puja 01-12-2026). Additive only.

-- ---------------------------------------------------------------- Rework orders
-- A rework order is an order row (so material receipt, production, inspection call and dispatch take it)
-- of type REWORK, made against an existing parent order. Its cost is booked against the PARENT order.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS order_type TEXT NOT NULL DEFAULT 'PO';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS parent_order_id INTEGER REFERENCES orders(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS orders_parent_order_idx ON orders (parent_order_id);

CREATE TABLE IF NOT EXISTS rework_orders (
  id               SERIAL PRIMARY KEY,
  order_id         INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  parent_order_id  INTEGER NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  rework_no        TEXT NOT NULL UNIQUE,
  reason           TEXT NOT NULL,
  items            JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_wt_kg      DECIMAL(14,3),
  operation        TEXT,
  where_done       TEXT NOT NULL DEFAULT 'TO_CONFIRM',
  where_note       TEXT,
  job_worker       TEXT,
  target_date      DATE,
  status           TEXT NOT NULL DEFAULT 'AWAITING_RETURN',
  status_note      TEXT,
  billable         BOOLEAN NOT NULL DEFAULT false,
  basis_kind       TEXT NOT NULL DEFAULT 'PENDING',
  basis_thread_id  TEXT,
  basis_subject    TEXT,
  basis_from       TEXT,
  basis_mail_date  TIMESTAMP(3),
  basis_document_id INTEGER,
  created_by_name  TEXT,
  created_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS rework_orders_parent_idx ON rework_orders (parent_order_id);

-- Returned material received at the factory (the rework order's material receipt).
CREATE TABLE IF NOT EXISTS rework_receipts (
  id               SERIAL PRIMARY KEY,
  rework_id        INTEGER NOT NULL REFERENCES rework_orders(id) ON DELETE CASCADE,
  receipt_date     DATE NOT NULL,
  challan_no       TEXT,
  items            JSONB NOT NULL DEFAULT '[]'::jsonb,
  wt_kg            DECIMAL(14,3),
  remarks          TEXT,
  created_by_name  TEXT,
  created_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS rework_receipts_rework_idx ON rework_receipts (rework_id);

-- Cost of the rework (job work, transport both ways, other) - booked against the parent order.
CREATE TABLE IF NOT EXISTS rework_costs (
  id               SERIAL PRIMARY KEY,
  rework_id        INTEGER NOT NULL REFERENCES rework_orders(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL,
  cost_date        DATE NOT NULL,
  amount           DECIMAL(14,2) NOT NULL,
  ref              TEXT,
  note             TEXT,
  created_by_name  TEXT,
  created_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS rework_costs_rework_idx ON rework_costs (rework_id);

-- ---------------------------------------------------------------- Offer auto-send
-- Global switch: OFF until Puja has reviewed. While OFF the offer is generated and logged as "would send".
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS offer_auto_send BOOLEAN NOT NULL DEFAULT false;

-- Per docket: "Hold for Puja" and the party mail the offer goes to (blank = from the enquiry mail).
ALTER TABLE "docket-party-name" ADD COLUMN IF NOT EXISTS offer_hold_for_puja BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "docket-party-name" ADD COLUMN IF NOT EXISTS offer_hold_reason TEXT;
ALTER TABLE "docket-party-name" ADD COLUMN IF NOT EXISTS offer_email TEXT;

-- Per party: "Hold for Puja" (every docket of the party).
CREATE TABLE IF NOT EXISTS offer_party_holds (
  id               SERIAL PRIMARY KEY,
  party_key        TEXT NOT NULL UNIQUE,
  party_name       TEXT NOT NULL,
  reason           TEXT,
  created_by_name  TEXT,
  created_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Every offer generated for sending: the check report, the PDF (S3) and the send result.
CREATE TABLE IF NOT EXISTS offer_sends (
  id               SERIAL PRIMARY KEY,
  docket_id        INTEGER NOT NULL,
  docket_no        TEXT,
  party_name       TEXT,
  bom_check_run_id INTEGER,
  mode             TEXT NOT NULL,
  status           TEXT NOT NULL,
  reason           TEXT,
  to_emails        TEXT,
  cc_emails        TEXT,
  file_name        TEXT,
  s3_key           TEXT,
  content_hash     TEXT,
  offer_value      DECIMAL(16,2),
  check_report     JSONB NOT NULL DEFAULT '{}'::jsonb,
  message_id       TEXT,
  error            TEXT,
  decided_by_name  TEXT,
  sent_at          TIMESTAMP(3),
  created_at       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS offer_sends_docket_idx ON offer_sends (docket_id, id);
CREATE INDEX IF NOT EXISTS offer_sends_created_idx ON offer_sends (created_at);
