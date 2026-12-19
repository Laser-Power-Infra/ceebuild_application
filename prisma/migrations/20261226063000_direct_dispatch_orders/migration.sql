-- Direct-dispatch orders (Puja 19-12-2026): an OBND order (Laser "OBND" PO, e.g. O226Y-00051 UPCL) never gets an RM indent
-- or production – only direct dispatch entries. Flag on the order; set for every order whose own PO copy is named "OBND"
-- with its PO no. Additive and idempotent.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS direct_dispatch BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS direct_dispatch_reason TEXT;

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT DISTINCT o.id, o.po_number FROM orders o JOIN order_documents d ON d.order_id = o.id
    WHERE NOT o.direct_dispatch AND d.file_name ~* '\mOBND\M'
      AND upper(regexp_replace(d.file_name, '[^A-Za-z0-9]', '', 'g')) LIKE '%' || upper(regexp_replace(o.po_number, '[^A-Za-z0-9]', '', 'g')) || '%'
  LOOP
    UPDATE orders SET direct_dispatch = true, direct_dispatch_reason = 'OBND PO – direct dispatch, no indent (Puja 19-12-2026)' WHERE id = r.id;
    INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
      VALUES ('orders', r.id, 'direct_dispatch', 'false', 'true – OBND PO ' || r.po_number || ': never an indent, direct dispatch entries only (Puja 19-12-2026)', 'system:migration 20261226063000');
  END LOOP;
END $$;
