-- Client-UoM qty on dispatch lines (Puja 18-12-2026): each mark line also carries the qty in the client's DI / DA unit
-- (KM, MTR, KG, NOS, SET), shown on the delivery challan. Additive and idempotent.
ALTER TABLE dispatch_lines ADD COLUMN IF NOT EXISTS client_qty NUMERIC(16,3);
ALTER TABLE dispatch_lines ADD COLUMN IF NOT EXISTS client_uom TEXT;

-- Once entry (Puja 18-12-2026, "through code in name of Tanmay"): UPCL Lot 1 truck HP11C4511 of 18-12-2026 on PO NC26Y-00008
-- against DI HV26Y-020 (UPCL DA 1583 dt 08-12-2026), from the 1st-vehicle loading list (planning CPL0000096; SIN LEG / SIN BRD
-- struck off) and kanta slips 017929 / 017930 (empty 11,590 → after GI flat 12,160 → final 34,480 kg). Client qty in the
-- DI / DA unit: pipes 3 m bars → KM, GI flat by kanta kg, boards / clamps NOS / SET. Skipped if this truck is already entered.
DO $$
DECLARE o INT; di INT; d INT; fy TEXT := '2026-27'; n INT; ch TEXT; mk TEXT := 'mv:upclhp11c4511181226';
BEGIN
  SELECT id INTO o FROM orders WHERE upper(replace(po_number, ' ', '')) LIKE 'NC26Y-00008%' ORDER BY id LIMIT 1;
  IF o IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM dispatches WHERE order_id = o AND dispatch_date = DATE '2026-12-18' AND upper(replace(coalesce(vehicle_no, ''), ' ', '')) = 'HP11C4511') THEN RETURN; END IF;
  SELECT id INTO di FROM dispatch_instructions WHERE order_id = o AND upper(btrim(di_no)) = 'HV26Y-020' LIMIT 1;
  SELECT coalesce(max(substring(challan_no FROM 13)::int), 0) + 1 INTO n FROM dispatches
    WHERE challan_no LIKE 'DC/' || fy || '/%' AND substring(challan_no FROM 13) ~ '^[0-9]+$';
  ch := 'DC/' || fy || '/' || lpad(n::text, 4, '0');
  INSERT INTO dispatches (order_id, di_id, vehicle_no, challan_no, dispatch_date, pieces, wt_kg, remarks, created_by_name, created_at, updated_at)
    VALUES (o, di, 'HP11C4511', ch, DATE '2026-12-18', 626, 22890,
      '1st vehicle (25 MT), UPCL Lot 1, DA 1583 dt 08-12-2026. Kanta 017929 / 017930: GI flat group 570 kg, pipes + boards group 22,320 kg, total 22,890 kg. Invoice / e-way bill to follow. Entered by code on Puja''s instruction for Tanmay.',
      'Tanmay', now(), now())
    RETURNING id INTO d;
  INSERT INTO dispatch_lines (dispatch_id, item, mark_no, section, length_mm, pieces, unit_wt_kg, wt_kg, client_qty, client_uom) VALUES
    (d, 'GI earth strip', 'GI-FLAT', 'FLAT 35X6', 6000, 60, 9.891, 570, 570, 'KG'),
    (d, 'GI pipe', 'GI-PIPE-100 MM OUTER DIA', 'GI PIPE 100 NB (115 OD) CLASS B', 3000, 300, 36.6, 10980, 0.9, 'KM'),
    (d, 'GI pipe', 'GI-PIPE-150 MM OUTER DIA', 'GI PIPE 150 NB (166 OD) CLASS B', 3000, 240, 56.7, 13608, 0.72, 'KM'),
    (d, 'Danger board', 'DAN-BOARD-11KV', '250X1.6', 200, 4, 0.628, 2.512, 4, 'NOS'),
    (d, 'Danger board', 'DAN-BOARD-33KV', '250X1.6', 200, 2, 0.628, 1.256, 2, 'NOS'),
    (d, 'Danger board', 'DCL-1(11)', 'FLAT 30X3', 516, 6, 0.365, 2.19, 6, 'NOS'),
    (d, 'Stay clamp', 'STP-SC-2', 'FLAT 50X8', 348, 14, 1.093, 15.302, 14, 'SET');
  INSERT INTO weighbridge_slips (move_key, stage, kind, s3_key, file_name, file_hash, slip_no, vehicle_no, weight_kg, printed_net_kg, slip_time, ai_note, confirmed_by, confirmed_at, created_by, part_label) VALUES
    (mk, 'DISPATCH', 'EMPTY', NULL, '(typed by hand – no slip file)', 'typed:' || mk || ':EMPTY', '017929', 'HP11C4511', 11590, NULL, TIMESTAMPTZ '2026-12-18 09:15:00+05:30', 'typed from the slip (entry by code)', 'Tanmay', now(), 'Tanmay', NULL),
    (mk, 'DISPATCH', 'PART1', NULL, '(typed by hand – no slip file)', 'typed:' || mk || ':PART1', '017929', 'HP11C4511', 12160, 570, TIMESTAMPTZ '2026-12-18 09:58:00+05:30', 'typed from the slip (entry by code)', 'Tanmay', now(), 'Tanmay', 'GI flat 35x6'),
    (mk, 'DISPATCH', 'LOADED', NULL, '(typed by hand – no slip file)', 'typed:' || mk || ':LOADED', '017930', 'HP11C4511', 34480, 22320, TIMESTAMPTZ '2026-12-18 10:59:00+05:30', 'typed from the slip (entry by code)', 'Tanmay', now(), 'Tanmay', 'GI pipes 100 / 150 mm + danger boards + clamps');
  INSERT INTO weighbridge_slip_refs (move_key, ref_kind, ref_id, created_by) VALUES (mk, 'DISPATCH', d, 'Tanmay') ON CONFLICT DO NOTHING;
  INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
    VALUES ('dispatches', d, 'ALL_FIELDS', 'NONE (New Record)', 'Dispatch ' || ch || ' HP11C4511 18-12-2026, 7 mark lines, kanta 017929/017930 – entered by code (migration 20261225130000) on Puja''s instruction, in the name of Tanmay', 'system:migration 20261225130000 (for Tanmay)');
END $$;
