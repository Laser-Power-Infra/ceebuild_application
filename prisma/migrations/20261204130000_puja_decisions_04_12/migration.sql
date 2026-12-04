-- Puja's decisions of 04-12-2026 (M14 mail "full instructions R44–R92"), dated in the Costing Master.
-- Data only (cost_rates rows), inserted once; edit them in Admin → Costing Master like any other rate.
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, created_by_name)
SELECT s.kind, s.subject, s.value, s.unit, DATE '2026-12-04', 'Puja Agarwal 04-12-2026 (M14 instructions R82 / R84)', 'migration'
FROM (VALUES
  -- R84: P1 machine stopped: assess ≤ 30 min, fix ≤ 4 h; P2 running with a problem: assess ≤ 60 min, fix same shift;
  -- P3 minor: assess same shift, fix ≤ 3 days.
  ('MACHINE_ISSUE', 'P1_ASSESS_MIN', 30, 'min'),
  ('MACHINE_ISSUE', 'P1_FIX_MIN', 240, 'min'),
  ('MACHINE_ISSUE', 'P2_ASSESS_MIN', 60, 'min'),
  ('MACHINE_ISSUE', 'P3_FIX_DAYS', 3, 'days'),
  -- R82: MOQ = one month of need at the planned load; reorder at two weeks; change over 20 % → Puja.
  ('CONSUMABLE_MOQ', 'MOQ_MONTHS', 1, 'months'),
  ('CONSUMABLE_MOQ', 'REORDER_WEEKS', 2, 'weeks'),
  ('CONSUMABLE_MOQ', 'DEVIATION_PCT', 20, '%')
) AS s(kind, subject, value, unit)
WHERE NOT EXISTS (SELECT 1 FROM cost_rates c WHERE c.kind = s.kind AND c.subject = s.subject);
