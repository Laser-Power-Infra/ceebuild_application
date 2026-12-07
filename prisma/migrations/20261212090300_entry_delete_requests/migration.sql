-- Entry-level delete with Admin approval (Puja 07-12-2026). Additive and idempotent (applied from Admin › Maintenance).
-- Requests are approval_requests rows of type ENTRY_DELETE (ref_table / ref_id = the entry). An approved delete is a
-- soft delete recorded here: the entry row stays (store stock: active = false; RM lot: decision DELETED, 0 bars / kg;
-- production entry: 0 pieces) and its original values are kept in snapshot. Never a hard DELETE.
CREATE TABLE IF NOT EXISTS entry_deletes (
  id                serial PRIMARY KEY,
  -- rm_store_stock | rm_receipt_lots | production_entry
  ref_table         text        NOT NULL,
  ref_id            integer     NOT NULL,
  -- STORE_STOCK | RM_LOT | PROD_ENTRY
  kind              text        NOT NULL,
  -- approval_requests.id; null = Admin direct delete
  request_id        integer,
  details           text,
  reason            text        NOT NULL,
  requested_by_id   integer,
  requested_by_name text,
  requested_at      timestamptz,
  approved_by_id    integer,
  approved_by_name  text,
  approved_remark   text,
  deleted_at        timestamptz NOT NULL DEFAULT now(),
  snapshot          jsonb       NOT NULL DEFAULT '{}'::jsonb
);

CREATE UNIQUE INDEX IF NOT EXISTS entry_deletes_ref_uq ON entry_deletes (ref_table, ref_id);
CREATE INDEX IF NOT EXISTS entry_deletes_request_idx ON entry_deletes (request_id);

-- Pending delete requests are looked up per entry on every stock / plan read.
CREATE INDEX IF NOT EXISTS approval_requests_ref_idx ON approval_requests (ref_table, ref_id);
