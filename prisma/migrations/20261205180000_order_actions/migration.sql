-- Per-order action plan (user 05-12-2026). Additive.
CREATE TABLE IF NOT EXISTS order_actions (
  id           serial PRIMARY KEY,
  order_id     integer NOT NULL,
  code         text NULL,           -- standard action code (BOM_VALIDATION, QAP, DRAWINGS, INDENT, INSPECTION_CALL, DISPATCH_PLAN); NULL = added by hand
  action       text NOT NULL,
  owner        text NULL,
  target_date  date NULL,
  status       text NOT NULL DEFAULT 'OPEN',   -- OPEN | DONE | DROPPED
  link         text NULL,           -- related record (drawing, indent, PO, inspection call)
  remarks      text NULL,
  created_by   text NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   text NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_actions_order_idx ON order_actions (order_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS order_actions_std_key ON order_actions (order_id, code) WHERE code IS NOT NULL;
