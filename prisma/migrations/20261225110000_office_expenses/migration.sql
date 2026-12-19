-- Office expenses (Puja 19-12-2026: "expence tab" after Enquiry and Costing: item name + amount, stored, entries listed below).
-- Additive, idempotent.
CREATE TABLE IF NOT EXISTS office_expenses (
  id              SERIAL PRIMARY KEY,
  item_name       TEXT NOT NULL,
  amount          NUMERIC(14,2) NOT NULL,
  created_at      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  created_by_id   INTEGER NULL,
  created_by_name TEXT NULL
);
CREATE INDEX IF NOT EXISTS office_expenses_created_idx ON office_expenses (created_at);
