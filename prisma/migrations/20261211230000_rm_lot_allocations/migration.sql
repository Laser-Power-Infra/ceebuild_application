-- Puja 06-12-2026 (Aanchal 4-5 Dec receipts): one received lot can serve several orders. Allocation per lot:
-- the indent line's order first, then other orders by priority (High > Normal > Low, then due date), the rest FREE
-- (order_id NULL = free stock). Additive and idempotent.
CREATE TABLE IF NOT EXISTS rm_lot_allocations (
  id              serial PRIMARY KEY,
  lot_id          integer NOT NULL REFERENCES rm_receipt_lots(id) ON DELETE CASCADE,
  order_id        integer REFERENCES orders(id) ON DELETE SET NULL,
  indent_line_id  integer,
  bars            integer NOT NULL DEFAULT 0,
  kg              numeric(14,3) NOT NULL DEFAULT 0,
  basis           text NOT NULL DEFAULT 'INDENT',      -- INDENT / PRIORITY / MANUAL / FREE
  reason          text,
  active          boolean NOT NULL DEFAULT true,
  created_by_name text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rm_lot_allocations_lot ON rm_lot_allocations (lot_id) WHERE active;
CREATE INDEX IF NOT EXISTS rm_lot_allocations_order ON rm_lot_allocations (order_id) WHERE active;
