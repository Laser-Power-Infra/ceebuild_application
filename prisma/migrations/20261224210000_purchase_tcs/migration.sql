-- Mill TC with the purchase line (Puja 17-12-2026): a TC uploaded for an order + section before (or without) an RM receipt
-- in the app – e.g. GI pipe / bought-out bought ready, or a TC that comes with the purchase. It counts for the inspection
-- call's "Mill TC / heat no" check and is attached by itself to the receipt of that order + section when one is entered.
-- Additive and idempotent.
CREATE TABLE IF NOT EXISTS purchase_tcs (
  id              SERIAL PRIMARY KEY,
  order_id        INT NOT NULL,
  section_key     TEXT,
  section_text    TEXT,
  vendor_name     TEXT,
  purchase_ref    TEXT,
  file_key        TEXT,
  file_name       TEXT,
  file_hash       TEXT,
  tc_no           TEXT,
  tc_date         DATE,
  heat_nos        TEXT,
  remarks         TEXT,
  receipt_id      INT,
  tc_doc_id       INT,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_tcs_order_idx ON purchase_tcs (order_id);
