-- Puja 06-12-2026. Additive / idempotent (can be applied from Admin › Maintenance).
--
-- A) Enquiry auto-close as lost: open enquiries more than this many days past their due date (else their received
--    date) are closed as "Lost – no response (auto)" by the daily job enquiry-auto-lost (logged; reopen on the
--    enquiry list).
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS enquiry_auto_lost_days INTEGER NOT NULL DEFAULT 30;

-- C) Tally receipts (T09) -> orders: one row per receipt line with its rule result. A link also writes
--    tl_order_links (tl_table 'tl_receipts') and one app collection (collections.reference 'TALLY-RCPT:<id>'), so the
--    order receivables / Home "Collected" read it. ON_ACCOUNT = advance / on-account receipt without an order (marked),
--    OTHER = party without sales (not a customer receipt). "No order" by Accounts is a Fix record (list rcptorder).
CREATE TABLE IF NOT EXISTS tl_receipt_links (
  tl_row_id BIGINT PRIMARY KEY,
  -- AUTO | LINKED | ON_ACCOUNT | OTHER
  state TEXT NOT NULL,
  order_id INTEGER,
  invoice_id INTEGER,
  collection_id INTEGER,
  -- BILL_REF | ORDER_REF | PARTY_AMOUNT | ADVANCE_REF | MANUAL | EXISTING
  rule TEXT,
  note TEXT,
  linked_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tl_receipt_links_order_idx ON tl_receipt_links (order_id);

INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('RCPT_AMOUNT_TOL_RS', 'Tally receipt -> order: amount tolerance (party + amount rule)', 1, NULL, 'Rs', false, 'Receipt (with or without TDS) equals the open invoice total within this many rupees.'),
  ('RCPT_MATCH_DAYS', 'Tally receipt -> order: invoices looked at before the receipt', 180, NULL, 'days', false, 'Party + amount rule: only invoices dated within this many days before the receipt.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('enquiry-auto-lost', 'Enquiry auto-close as lost (daily 06:40)', 'SCHEDULED', '40 6 * * *', TRUE,
   'Open enquiries more than Planning Settings "Enquiry auto-close (days)" past their due date (else received date) are closed as "Lost – no response (auto)", reason NO_RESPONSE; logged in edit_logs, reopen on the enquiry list. They drop out of approvals and My tasks.',
   'App only', 234),
  ('tally-receipt-link', 'Tally receipts -> orders (daily 07:50)', 'SCHEDULED', '50 7 * * *', TRUE,
   'Tally T09 receipts linked to orders by rules: invoice ref (bill-wise / narration) -> the invoice''s order, else order ref, else party + amount = one open invoice. One fit = auto-link + app collection; advance / on account without an order = marked; unclear = Accounts Fix list.',
   'App only', 235)
ON CONFLICT (job_key) DO NOTHING;
