-- Puja 18-12-2026 ("595 hi dikhana"): GI flat 35x6 on HP11C4511 (18-12-2026) shown as 595 kg (DA 1583 qty), not the
-- 570 kg kanta group net; the kanta slips stay as weighed. Old value in edit-logs. Idempotent.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT l.id, l.wt_kg, l.client_qty FROM dispatch_lines l JOIN dispatches d ON d.id = l.dispatch_id
    WHERE d.vehicle_no = 'HP11C4511' AND d.dispatch_date = DATE '2026-12-18' AND l.mark_no = 'GI-FLAT' AND coalesce(l.client_qty, 0) <> 595
  LOOP
    UPDATE dispatch_lines SET wt_kg = 595, client_qty = 595 WHERE id = r.id;
    INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
      VALUES ('dispatch_lines', r.id, 'wt_kg / client_qty', r.wt_kg::text || ' / ' || coalesce(r.client_qty::text, '–'), '595 / 595 kg (Puja: show 595)', 'system:migration 20261225150000 (Puja)');
  END LOOP;
END $$;
