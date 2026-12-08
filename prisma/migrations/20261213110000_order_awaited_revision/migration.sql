-- Revision awaited – fresh PO / MC (Puja 08-12-2026, Laser DTR fencing Badarpur): work goes ahead on an order's confirmed
-- revision (balance qty at a revised rate, on our offer / rate mail) before the client's fresh PO / MC arrives. The order is
-- NOT duplicated: the revision sits on the existing order; when the fresh PO comes, "Apply fresh PO" edits that order
-- (amendment no. / date when it is the same PO no., else the fresh PO no. saved as an alias of the order so Tally maps to
-- it; the revised line added to the PO lines). Counter-offers are recorded with their decision. Additive and idempotent.

CREATE TABLE IF NOT EXISTS order_awaited_revisions (
  id               SERIAL PRIMARY KEY,
  order_id         INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  description      TEXT NOT NULL,
  qty              NUMERIC(16, 3) NOT NULL,
  unit             TEXT NOT NULL,
  rate             NUMERIC(16, 2) NOT NULL,
  -- offer / mail the revision rests on, e.g. "Offer CEE-000542 dt 03-12-2026 + rate revision mail 05-12-2026"
  basis            TEXT NOT NULL,
  -- [{ "date": "2026-12-07", "by": "Dipjoy Saha (Laser)", "rate": 22500, "basis": "FORD", "decision": "REJECTED", "decidedOn": "2026-12-08", "note": "…" }]
  counter_offers   JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- AWAITED | APPLIED | CANCELLED
  status           TEXT NOT NULL DEFAULT 'AWAITED',
  note             TEXT,
  fresh_po_no      TEXT,
  fresh_po_date    DATE,
  fresh_mc_no      TEXT,
  applied_rate     NUMERIC(16, 2),
  applied_by_name  TEXT,
  applied_at       TIMESTAMPTZ,
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_awaited_revisions_order ON order_awaited_revisions (order_id, status);

-- Badarpur balance 33 sets (PO OZ26826-003 amended to 133 sets, MC M926Y-101; 100 sets supplied DN 167 / 168 dt 18-11-2026).
INSERT INTO order_awaited_revisions (order_id, description, qty, unit, rate, basis, counter_offers, note, created_by_name)
SELECT o.id,
       'Goat Proof Security GI Fencing for DTR (MCS040056) – Badarpur balance 33 sets, BOM CPL0000108 Rev 2 (incl. M1/M2), approved drg RDSS/ASSAM/22',
       33, 'SETS', 25500,
       'Offer CEE-000542 dt 03-12-2026 + rate revision mail 05-12-2026 (Rs 39,600/set withdrawn)',
       '[{"date":"2026-12-07","by":"Dipjoy Saha (Laser Power & Infra Limited)","rate":22500,"basis":"FORD","decision":"REJECTED","decidedOn":"2026-12-08","note":"Rate held at Rs 25,500/set"}]'::jsonb,
       'Balance of PO OZ26826-003 (amended to 133 sets, MC M926Y-101 for 33 sets). Advance processing on the confirmed rate; PO no. / MC of the fresh order to be applied when received.',
       'system:migration'
FROM orders o
WHERE regexp_replace(upper(o.po_number), '[^A-Z0-9]', '', 'g') = 'OZ26826003'
  AND NOT EXISTS (SELECT 1 FROM order_awaited_revisions r WHERE r.order_id = o.id AND r.basis LIKE 'Offer CEE-000542%');
