-- BOM validation: flags accepted with a reason (Puja 10-12-2026, "BOM shows validation but nothing can be validated",
-- UPCL NC26Y-00008 "Planning register 28-11-2026"). src/lib/bom/flagAccept.ts, src/modules/bom/server/validation.ts.
-- One active row per order + kind + item key:
--   SECTION          section key not in the approved GTP list (section_master.approved), accepted for this order;
--   MARK_LENGTH      MARK@len1,len2 – the mark's lengths differ on purpose (a new length flags again);
--   FRACTIONAL_SETS  MARK|SECTION|length|qty/set|sets|total – the row's fractional sets accepted (any change flags again).
-- Blank qty and kg/m are never accepted (fixed on the BOM). A withdrawn acceptance keeps its row (revoked_at), never deleted.
-- Every accept / withdraw is in edit_logs. Additive / idempotent (can be applied from Admin > Maintenance); before it the
-- BOM tab works as before and accepting is refused with this migration's name.
CREATE TABLE IF NOT EXISTS bom_flag_acceptances (
  id               serial PRIMARY KEY,
  order_id         int NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  upload_id        int REFERENCES bom_uploads(id) ON DELETE SET NULL,
  kind             text NOT NULL,
  item_key         text NOT NULL,
  detail           text,
  reason           text NOT NULL,
  accepted_by_id   int,
  accepted_by_name text,
  accepted_at      timestamptz NOT NULL DEFAULT now(),
  revoked_at       timestamptz,
  revoked_by_name  text,
  CONSTRAINT bom_flag_acceptances_kind_chk CHECK (kind IN ('SECTION', 'MARK_LENGTH', 'FRACTIONAL_SETS'))
);
CREATE UNIQUE INDEX IF NOT EXISTS bom_flag_acceptances_active_uq ON bom_flag_acceptances (order_id, kind, item_key) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS bom_flag_acceptances_order_idx ON bom_flag_acceptances (order_id);
