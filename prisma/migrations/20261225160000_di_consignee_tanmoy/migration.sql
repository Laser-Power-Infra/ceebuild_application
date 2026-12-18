-- DI consignee / delivery address (Puja 18-12-2026): a client DI names its own consignee and "dispatch to" address, which
-- the delivery challan must print (the order's own address is not enough). Additive and idempotent.
ALTER TABLE dispatch_instructions ADD COLUMN IF NOT EXISTS consignee TEXT;
ALTER TABLE dispatch_instructions ADD COLUMN IF NOT EXISTS delivery_to TEXT;

-- Once fixes for HP11C4511 (18-12-2026), Puja "ok" 18-12-2026 20:57:
-- 1. DI HV26Y-020 consignee + dispatch-to address as printed on the DI.
UPDATE dispatch_instructions di SET
  consignee = 'Uttarakhand Power Corporation Limited, Executive Engineer, Electricity Distribution Division, Rishikesh, PIN 249201, Uttarakhand (GSTIN 05AAACU6007G1ZP)',
  delivery_to = 'Laser Power & Infra Limited, C/O Mr. Ram Bharosha Raturi, Laal Paani, Plot No. 2, Khandgaon-3, Motichur Corridor, Rishikesh, Dehradun, Uttarakhand (GSTIN 05AAACL4776D1ZO). Site contacts: Mr. Ranjit Roy 6295758578, Mr. Subhasish Roy 8017744594, Mr. Suman Ghosh 9748446046'
FROM orders o WHERE o.id = di.order_id AND upper(btrim(di.di_no)) = 'HV26Y-020' AND upper(replace(o.po_number, ' ', '')) LIKE 'NC26Y-00008%' AND di.consignee IS NULL;
-- 2. Packing list of the truck: GI flat 35x6 at 595.003 kg (UPCL DA 1583), as on the challan.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT pl.id, pl.black_kg FROM packing_list_lines pl JOIN packing_lists p ON p.id = pl.packing_list_id JOIN dispatches d ON d.id = p.dispatch_id
    WHERE d.vehicle_no = 'HP11C4511' AND d.dispatch_date = DATE '2026-12-18' AND pl.mark_no = 'GI-FLAT' AND coalesce(pl.black_kg, 0) <> 595.003
  LOOP
    UPDATE packing_list_lines SET black_kg = 595.003 WHERE id = r.id;
    INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
      VALUES ('packing_list_lines', r.id, 'black_kg', r.black_kg::text, '595.003 (UPCL DA 1583, as on the challan) – Puja 18-12-2026', 'system:migration 20261225160000');
  END LOOP;
-- 3. Name as in the app: Tanmoy (not Tanmay).
  UPDATE dispatches SET created_by_name = 'Tanmoy' WHERE created_by_name = 'Tanmay' AND vehicle_no = 'HP11C4511' AND dispatch_date = DATE '2026-12-18';
  UPDATE weighbridge_slips SET confirmed_by = 'Tanmoy', created_by = 'Tanmoy' WHERE move_key = 'mv:upclhp11c4511181226' AND created_by = 'Tanmay';
  UPDATE weighbridge_slip_refs SET created_by = 'Tanmoy' WHERE move_key = 'mv:upclhp11c4511181226' AND created_by = 'Tanmay';
  UPDATE dispatches SET remarks = replace(remarks, 'for Tanmay.', 'for Tanmoy.') WHERE vehicle_no = 'HP11C4511' AND dispatch_date = DATE '2026-12-18';
END $$;
