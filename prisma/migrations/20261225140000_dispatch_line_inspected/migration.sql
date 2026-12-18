-- Inspected qty on dispatch lines (Puja 18-12-2026, "in the invoice mention qty inspected"): the qty the client's
-- inspection cleared for the item (UPCL DA / MICC) in the client's unit, with its reference – printed on the challan
-- and the invoice draft. Additive and idempotent.
ALTER TABLE dispatch_lines ADD COLUMN IF NOT EXISTS insp_qty NUMERIC(16,3);
ALTER TABLE dispatch_lines ADD COLUMN IF NOT EXISTS insp_ref TEXT;

-- HP11C4511 (18-12-2026, NC26Y-00008): UPCL DA No. 1583 dt 08-12-2026 (SE I&QA) quantities.
UPDATE dispatch_lines l SET insp_qty = v.q, insp_ref = 'UPCL DA 1583 dt 08-12-2026 (' || v.u || ')'
FROM (VALUES ('GI-FLAT', 595.003, 'KG'), ('GI-PIPE-100 MM OUTER DIA', 1.795, 'KM'), ('GI-PIPE-150 MM OUTER DIA', 1.302, 'KM'),
             ('DAN-BOARD-11KV', 4, 'NOS'), ('DAN-BOARD-33KV', 2, 'NOS'), ('STP-SC-2', 14, 'NOS')) AS v(m, q, u),
     dispatches d
WHERE l.dispatch_id = d.id AND d.vehicle_no = 'HP11C4511' AND d.dispatch_date = DATE '2026-12-18' AND l.mark_no = v.m AND l.insp_qty IS NULL;
-- DCL-1(11) is the clamp of the 11 kV danger board (DA item 8 "with clamp"): same 4 nos cleared with the boards.
UPDATE dispatch_lines l SET insp_ref = 'UPCL DA 1583 dt 08-12-2026 – clamp of 11 kV danger board (item 8)'
FROM dispatches d WHERE l.dispatch_id = d.id AND d.vehicle_no = 'HP11C4511' AND d.dispatch_date = DATE '2026-12-18' AND l.mark_no = 'DCL-1(11)' AND l.insp_ref IS NULL;
