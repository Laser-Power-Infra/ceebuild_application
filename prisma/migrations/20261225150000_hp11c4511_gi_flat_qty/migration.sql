-- Puja 18-12-2026: on the HP11C4511 challan the GI earth strip 35x6 shows 595.003 kg (UPCL DA 1583 qty), not the kanta
-- group net of 570 kg (kanta stays on the dispatch / slips). Once fix, logged.
DO $$
DECLARE l INT;
BEGIN
  SELECT dl.id INTO l FROM dispatch_lines dl JOIN dispatches d ON d.id = dl.dispatch_id
    WHERE d.vehicle_no = 'HP11C4511' AND d.dispatch_date = DATE '2026-12-18' AND dl.mark_no = 'GI-FLAT' AND dl.client_qty IN (570, 595) LIMIT 1;
  IF l IS NULL THEN RETURN; END IF;
  UPDATE dispatch_lines SET client_qty = 595.003, wt_kg = 595.003 WHERE id = l;
  INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
    VALUES ('dispatch_lines', l, 'client_qty / wt_kg', '570 kanta net / 595 (earlier fix)', '595.003 (UPCL DA 1583 qty) – Puja 18-12-2026', 'system:migration 20261225150000');
END $$;
