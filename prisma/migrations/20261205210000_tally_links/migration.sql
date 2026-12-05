-- Tally link table (user 05-12-2026): the Tally voucher each app record was matched to by the reconciliation
-- (purchase ↔ indent / PO line, job work ↔ galvanising / outside challan, sales ↔ invoice). Read-only towards Tally:
-- the app cost never depends on it; it only lets each order cost line show its voucher and remembers a confirmed
-- (or rejected) match. Additive only.

CREATE TABLE IF NOT EXISTS tally_links (
  id            SERIAL PRIMARY KEY,
  -- rm_indent_lines | galv_challans | outside_challans | invoices
  app_table     TEXT NOT NULL,
  app_id        TEXT NOT NULL,
  -- tl_purchase | tl_jobwork | tl_sales
  tally_table   TEXT NOT NULL,
  tally_id      TEXT NOT NULL,
  voucher_no    TEXT,
  voucher_date  DATE,
  -- How it was matched: PO ref, supplier + section, challan no., PO + party, invoice no.
  basis         TEXT,
  -- AUTO (found by the reconciliation) | CONFIRMED (Admin / accounts) | REJECTED (never re-linked)
  status        TEXT NOT NULL DEFAULT 'AUTO',
  decided_by    TEXT,
  decided_at    TIMESTAMPTZ,
  remark        TEXT,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT tally_links_pair_key UNIQUE (app_table, app_id, tally_table, tally_id)
);
CREATE INDEX IF NOT EXISTS tally_links_app_idx ON tally_links (app_table, app_id);
CREATE INDEX IF NOT EXISTS tally_links_status_idx ON tally_links (status);
