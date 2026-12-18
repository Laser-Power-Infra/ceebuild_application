-- Mark-wise dispatch + delivery challan (Puja 18-12-2026, UPCL): a truck can carry some marks of an item and leave others
-- for the next truck, so a dispatch carries one line per mark (pieces, unit wt, kg) and gets its own delivery challan no.
-- (DC/<FY>/<nnnn>) printed from the app right after the entry. Additive and idempotent.
CREATE TABLE IF NOT EXISTS dispatch_lines (
  id           SERIAL PRIMARY KEY,
  dispatch_id  INT NOT NULL REFERENCES dispatches(id) ON DELETE CASCADE,
  item         TEXT,
  mark_no      TEXT NOT NULL,
  part_no      TEXT,
  section      TEXT,
  length_mm    INT,
  pieces       INT NOT NULL,
  unit_wt_kg   NUMERIC(14,3),
  wt_kg        NUMERIC(16,3)
);
CREATE INDEX IF NOT EXISTS dispatch_lines_dispatch_idx ON dispatch_lines (dispatch_id);
CREATE INDEX IF NOT EXISTS dispatch_lines_mark_idx ON dispatch_lines (upper(btrim(mark_no)));

ALTER TABLE dispatches ADD COLUMN IF NOT EXISTS challan_no TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS dispatches_challan_no_key ON dispatches (challan_no) WHERE challan_no IS NOT NULL;

-- DI item lines (Puja 18-12-2026): a client DI lists items in mixed units (m, km, nos, kg, sets), so one "pieces" field is
-- wrong (HV26Y-020 was saved as 1,302 "pieces" = metres of GI pipe). Each DI keeps its lines + client DI / MC / IC refs.
CREATE TABLE IF NOT EXISTS dispatch_instruction_lines (
  id          SERIAL PRIMARY KEY,
  di_id       INT NOT NULL REFERENCES dispatch_instructions(id) ON DELETE CASCADE,
  line_no     INT NOT NULL,
  description TEXT NOT NULL,
  uom         TEXT,
  qty         NUMERIC(16,3) NOT NULL
);
CREATE INDEX IF NOT EXISTS dispatch_instruction_lines_di_idx ON dispatch_instruction_lines (di_id);
ALTER TABLE dispatch_instructions ADD COLUMN IF NOT EXISTS client_di_no TEXT;
ALTER TABLE dispatch_instructions ADD COLUMN IF NOT EXISTS mc_no TEXT;
ALTER TABLE dispatch_instructions ADD COLUMN IF NOT EXISTS ic_no TEXT;

-- Once fix: Laser DI HV26Y-020 dt 15-12-2026 (UPCL Lot 1, PO NC26Y-00008) as per the DI copy mailed by Saurav Banerjee on
-- 16-12-2026 ("Qty Dispatch Now" column). Only when the DI has no lines yet; old values kept in edit-logs.
DO $$
DECLARE d INT; old TEXT;
BEGIN
  SELECT di.id, json_build_object('pieces', di.pieces, 'wt_kg', di.wt_kg, 'remarks', di.remarks)::text INTO d, old
    FROM dispatch_instructions di JOIN orders o ON o.id = di.order_id
    WHERE upper(btrim(di.di_no)) = 'HV26Y-020' AND upper(replace(o.po_number, ' ', '')) LIKE 'NC26Y-00008%' LIMIT 1;
  IF d IS NULL OR EXISTS (SELECT 1 FROM dispatch_instruction_lines WHERE di_id = d) THEN RETURN; END IF;
  INSERT INTO dispatch_instruction_lines (di_id, line_no, description, uom, qty) VALUES
    (d, 1, 'GI PIPE 150MM DIA CLASS-B', 'MTR', 1302),
    (d, 2, 'GI PIPE 100MM DIA CLASS-B', 'KM', 1.8),
    (d, 3, 'MS EARTHING ROD (20X2500MM)', 'NOS', 1500),
    (d, 4, 'GI EARTH STRIP 35X6MM', 'KG', 595),
    (d, 5, 'GI EARTH STRIP 25X6MM', 'MTR', 1125),
    (d, 6, 'STAY SET (1.8 M X 16 MM)', 'SET', 8),
    (d, 7, 'STAY SET (1.8 M X 20 MM)', 'SET', 6),
    (d, 8, 'STAY CLAMP (50X8)', 'SET', 14),
    (d, 9, 'GALVANISED M.S. CHANNEL 125X65X6MM', 'KG', 1336.2),
    (d, 10, 'DANGER BOARD-33KV', 'NOS', 2),
    (d, 11, 'DANGER BOARD-11KV', 'NOS', 4);
  UPDATE dispatch_instructions SET pieces = NULL, wt_kg = NULL, client_di_no = '4267/EDC(R)/DDN/UPCL', mc_no = 'RC26Y-009',
    ic_no = 'F926Y-020, F926Y-021', remarks = 'Lot 1 – Hardware & GI pipe (Laser DI HV26Y-020; draft HV26Y-019 superseded). Consignee copy of LR mandatory with the material.'
    WHERE id = d;
  INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
    VALUES ('dispatch_instructions', d, 'DI_LINES_ONCE_FIX', old, '11 DI lines from the DI copy (mail 16-12-2026); pieces / wt cleared (mixed units)', 'system:migration 20261225100000');
END $$;
