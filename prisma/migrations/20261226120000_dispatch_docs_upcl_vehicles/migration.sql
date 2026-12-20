-- Dispatch documents as Puja wants them (19/20-12-2026): the DI carries the client's billing address, contact persons and
-- project name (from the client's "Consignee / Delivery / Billing address" sheet); a dispatch carries transporter + driver
-- mobile; each dispatch line names its DI line so the packing list follows the party's line items. Additive, idempotent.
ALTER TABLE dispatch_instructions ADD COLUMN IF NOT EXISTS billing_address TEXT;
ALTER TABLE dispatch_instructions ADD COLUMN IF NOT EXISTS contact_persons TEXT;
ALTER TABLE dispatch_instructions ADD COLUMN IF NOT EXISTS project_name TEXT;
ALTER TABLE dispatches ADD COLUMN IF NOT EXISTS transporter TEXT;
ALTER TABLE dispatches ADD COLUMN IF NOT EXISTS driver_mobile TEXT;
ALTER TABLE dispatch_lines ADD COLUMN IF NOT EXISTS di_line_no INT;

-- Dispatch intimation to the client (Puja 20-12-2026, "send final intimation to client … configure same in the system"):
-- one row per intimation (part / final), the dispatches it covers and where it went.
CREATE TABLE IF NOT EXISTS dispatch_intimations (
  id           SERIAL PRIMARY KEY,
  di_id        INT NOT NULL REFERENCES dispatch_instructions(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL DEFAULT 'PART',
  dispatch_ids INT[] NOT NULL DEFAULT '{}',
  subject      TEXT,
  body         TEXT,
  sent_to      TEXT,
  mail_thread  TEXT,
  status       TEXT NOT NULL DEFAULT 'DRAFT',
  sent_at      TIMESTAMPTZ,
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dispatch_intimations_di_idx ON dispatch_intimations (di_id);

-- Once data (Puja 19-12-2026): DI HV26Y-020 addresses as per the client's sheet; vehicles UK 07CD 2237 (challan CBFO178) and
-- JH 02BP 9555 (challan CBFO179, Raj Carrier Pvt. Ltd., LR 23343) entered mark-wise; DI line nos. on the 1st vehicle's lines.
DO $$
DECLARE o INT; di INT; d INT;
BEGIN
  SELECT id INTO o FROM orders WHERE upper(replace(po_number, ' ', '')) LIKE 'NC26Y-00008%' ORDER BY id LIMIT 1;
  IF o IS NULL THEN RETURN; END IF;
  SELECT id INTO di FROM dispatch_instructions WHERE order_id = o AND upper(btrim(di_no)) = 'HV26Y-020' LIMIT 1;
  IF di IS NULL THEN RETURN; END IF;
  UPDATE dispatch_instructions SET
    consignee = 'Uttarakhand Power Corporation Limited, Executive Engineer, Electricity Distribution Division, Rishikesh, PIN 249201, Uttarakhand · GSTIN 05AAACU6007G1ZP – A/c of Laser Power & Infra Limited',
    delivery_to = 'Laser Power & Infra Limited, C/O Mr. Ram Bharosha Raturi, Laal Paani, Plot No. 2, Khandgaon-3, Motichur Corridor, Rishikesh, Dehradun, Uttarakhand 249201',
    billing_address = coalesce(billing_address, 'Laser Power & Infra Limited, Building No. 981, Veer Bhadra Marg, Avas Vikas Colony, Rishikesh, Dist. Dehradun, Uttarakhand 249201 · GSTIN 05AAACL4776D1ZO'),
    contact_persons = coalesce(contact_persons, 'Mr. Subhasish Roy 8017744594 · Mr. Suman Ghosh 9748446046 · Mr. Ranjit Roy 6295758578'),
    project_name = coalesce(project_name, 'UPCL RDSS – Rishikesh (PKG – D)')
    WHERE id = di;
  UPDATE dispatch_lines l SET di_line_no = x.n FROM (VALUES ('GI-FLAT', 4), ('GI-PIPE-100 MM OUTER DIA', 2), ('GI-PIPE-150 MM OUTER DIA', 1), ('DAN-BOARD-11KV', 11), ('DAN-BOARD-33KV', 10), ('DCL-1(11)', 11), ('STP-SC-2', 8)) AS x(m, n), dispatches ds
    WHERE ds.id = l.dispatch_id AND ds.di_id = di AND upper(replace(coalesce(ds.vehicle_no, ''), ' ', '')) = 'HP11C4511' AND l.mark_no = x.m AND l.di_line_no IS NULL;

  IF NOT EXISTS (SELECT 1 FROM dispatches WHERE order_id = o AND upper(replace(coalesce(vehicle_no, ''), ' ', '')) = 'UK07CD2237') THEN
    INSERT INTO dispatches (order_id, di_id, vehicle_no, challan_no, dispatch_date, pieces, wt_kg, remarks, created_by_name, created_at, updated_at)
      VALUES (o, di, 'UK 07CD 2237', 'CBFO178', DATE '2026-12-19', 1514, 9726.9,
        '2nd vehicle (10 MT), Dhulagarh → Rishikesh. Earthing rods 60 bundles × 25, stay sets 14 kits. Weight standard (galvanised) – kanta to be entered. Invoice / e-way bill to follow. Entered by code on Puja''s instruction.',
        'PUJA AGARWAL', now(), now()) RETURNING id INTO d;
    INSERT INTO dispatch_lines (dispatch_id, item, mark_no, section, length_mm, pieces, unit_wt_kg, wt_kg, client_qty, client_uom, insp_qty, insp_ref, di_line_no) VALUES
      (d, 'Earthing rod', 'EW-ROD-20X2500', 'RD 20 + FL 40X3', 2500, 1500, 6.39, 9585, 1500, 'NOS', 1500, 'UPCL DA 1583 dt 08-12-2026 (NOS)', 3),
      (d, 'Stay set', 'STAY-SET-11KV', 'RD 16 x 1800 kit', 1800, 8, 8.71, 69.68, 8, 'SET', 8, 'UPCL DA 1583 dt 08-12-2026 (SET)', 6),
      (d, 'Stay set', 'STAY-SET-33KV', 'RD 20 x 1800 kit', 1800, 6, 12.04, 72.24, 6, 'SET', 6, 'UPCL DA 1583 dt 08-12-2026 (SET)', 7);
    INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
      VALUES ('dispatches', d, 'ALL_FIELDS', 'NONE (New Record)', 'Dispatch CBFO178 UK 07CD 2237 19-12-2026, 3 lines (DI items 3, 6, 7) – entered by code (migration 20261226120000) on Puja''s instruction', 'system:migration 20261226120000');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM dispatches WHERE order_id = o AND upper(replace(coalesce(vehicle_no, ''), ' ', '')) = 'JH02BP9555') THEN
    INSERT INTO dispatches (order_id, di_id, vehicle_no, challan_no, lr_no, transporter, driver_mobile, dispatch_date, pieces, wt_kg, remarks, created_by_name, created_at, updated_at)
      VALUES (o, di, 'JH 02BP 9555', 'CBFO179', '23343', 'Raj Carrier Pvt. Ltd.', '9931090975', DATE '2026-12-19', 696, 24635.3,
        '3rd vehicle (25 MT), Dhulagarh → Rishikesh – balance of DI HV26Y-020. Strip 25x6: 6 bundles × 31. Weight standard (galvanised) – kanta to be entered. 100 NB pipe 299 nos = 0.897 km vs 0.895 km in DA 1583. Invoice / e-way bill to follow. Entered by code on Puja''s instruction.',
        'PUJA AGARWAL', now(), now()) RETURNING id INTO d;
    INSERT INTO dispatch_lines (dispatch_id, item, mark_no, section, length_mm, pieces, unit_wt_kg, wt_kg, client_qty, client_uom, insp_qty, insp_ref, di_line_no) VALUES
      (d, 'GI pipe', 'GI-PIPE-150 MM OUTER DIA', 'GI PIPE 150 NB (166 OD) CLASS B', 3000, 194, 56.7, 10999.8, 582, 'MTR', 582, 'UPCL DA 1583 dt 08-12-2026 (MTR)', 1),
      (d, 'GI pipe', 'GI-PIPE-100 MM OUTER DIA', 'GI PIPE 100 NB (115 OD) CLASS B', 3000, 299, 36.6, 10943.4, 0.897, 'KM', 0.895, 'UPCL DA 1583 dt 08-12-2026 (KM)', 2),
      (d, 'GI earth strip', 'GI-FLAT-25', 'FLAT 25X6', 6000, 186, 7.29, 1355.94, 1116, 'MTR', 1125, 'UPCL DA 1583 dt 08-12-2026 (MTR)', 5),
      (d, 'Channel', 'CHNL-125X65', 'ISMC 125X65', 6000, 17, 78.6, 1336.2, 1336.2, 'KG', 1336.2, 'UPCL DA 1583 dt 08-12-2026 (KG)', 9);
    INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
      VALUES ('dispatches', d, 'ALL_FIELDS', 'NONE (New Record)', 'Dispatch CBFO179 JH 02BP 9555 19-12-2026 (Raj Carrier, LR 23343), 4 lines (DI items 1, 2, 5, 9) – entered by code (migration 20261226120000) on Puja''s instruction', 'system:migration 20261226120000');
  END IF;
END $$;
