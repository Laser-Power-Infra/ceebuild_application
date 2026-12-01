-- Puja 01-12-2026 (M-list, high priority): planning register clean-up and derived workbook removal.
-- Additive only. Legacy rows are never deleted: they are flagged and every lg_* view / rule / screen skips them.

-- Source status: ACTIVE, or EXCLUDED (e.g. Puja's derived workbook – a calculation, not source data).
ALTER TABLE "lg_source" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "lg_source" ADD COLUMN IF NOT EXISTS "status_reason" TEXT;
ALTER TABLE "lg_source" ADD COLUMN IF NOT EXISTS "status_changed_at" TIMESTAMPTZ;

-- Row flags. lg_row is read-only (rules lg_row_no_update / lg_row_no_delete), so the flags live beside it:
-- excluded_reason (FORMULA_RESIDUE / NO_PLANNING_NO) and duplicate_of (repeated planning line: kept row id).
CREATE TABLE IF NOT EXISTS "lg_row_flags" (
  "lg_row_id" BIGINT PRIMARY KEY REFERENCES "lg_row" ("id"),
  "source_id" INTEGER NOT NULL REFERENCES "lg_source" ("id"),
  "excluded_reason" TEXT,
  "duplicate_of" BIGINT REFERENCES "lg_row" ("id"),
  "set_by" TEXT,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "lg_row_flags_source_idx" ON "lg_row_flags" ("source_id");
CREATE INDEX IF NOT EXISTS "lg_row_flags_dup_idx" ON "lg_row_flags" ("duplicate_of") WHERE "duplicate_of" IS NOT NULL;

-- Migrated register (commit 8b2b3b3): repeated lines point to the first line of the group.
ALTER TABLE "register_lines" ADD COLUMN IF NOT EXISTS "duplicate_of_id" INTEGER;
CREATE INDEX IF NOT EXISTS "register_lines_duplicate_idx" ON "register_lines" ("duplicate_of_id") WHERE "duplicate_of_id" IS NOT NULL;

-- A legacy row counts only when it is not excluded and its source is ACTIVE.
CREATE OR REPLACE FUNCTION lg_row_active(p_id BIGINT) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT p_id IS NULL OR EXISTS (SELECT 1 FROM lg_row r JOIN lg_source s ON s.id = r.source_id LEFT JOIN lg_row_flags f ON f.lg_row_id = r.id WHERE r.id = p_id AND f.excluded_reason IS NULL AND s.status = 'ACTIVE')
$$;

-- Pending / stage per planning line: duplicates are not lines of their own. Movements (S1) booked against
-- a duplicate count on the kept line - snapshot done figures take the highest of the kept line and its copies.
CREATE OR REPLACE VIEW "lg_v_order_stage" AS
WITH mv AS (
  SELECT coalesce(r.duplicate_of, m.planning_lg_row_id) AS kept_id, m.move_type, m.pcs, m.kg_std
  FROM lg_movement_link m LEFT JOIN lg_row_flags r ON r.lg_row_id = m.planning_lg_row_id
  WHERE m.planning_lg_row_id IS NOT NULL
), pp AS (
  SELECT coalesce(r.duplicate_of, pp.planning_lg_row_id) AS kept_id, pp.process, max(pp.done_pcs) AS done_pcs
  FROM lg_production_progress pp LEFT JOIN lg_row_flags r ON r.lg_row_id = pp.planning_lg_row_id
  GROUP BY 1, 2
)
SELECT pl.lg_row_id, pl.planning_key, p.planning_no, pl.bom_sl_no, pl.lg_order_id, o.label AS order_label, o.order_id, pl.mark_no, pl.item_id, pl.finish,
  pl.req_pcs, pl.req_kg_std,
  (SELECT pp.done_pcs FROM pp WHERE pp.kept_id = pl.lg_row_id AND pp.process = 'CUTTING')::numeric(16,3) AS cut_pcs,
  (SELECT pp.done_pcs FROM pp WHERE pp.kept_id = pl.lg_row_id AND pp.process = 'PACKING')::numeric(16,3) AS packed_pcs,
  coalesce(sum(m.pcs) FILTER (WHERE m.move_type = 'ANIL OUT'), 0) AS anl_out_pcs,
  coalesce(sum(m.pcs) FILTER (WHERE m.move_type = 'ANIL IN'), 0) AS anl_in_pcs,
  coalesce(sum(m.pcs) FILTER (WHERE m.move_type IN ('GAL OUT', 'RE-GI OUT')), 0) AS gal_out_pcs,
  coalesce(sum(m.pcs) FILTER (WHERE m.move_type IN ('GAL IN', 'RE-GI IN')), 0) AS gal_in_pcs,
  coalesce(sum(m.pcs) FILTER (WHERE m.move_type = 'SEGREGATION'), 0) AS seg_pcs,
  coalesce(sum(m.pcs) FILTER (WHERE m.move_type = 'SALE'), 0) AS sale_pcs,
  coalesce(sum(m.kg_std) FILTER (WHERE m.move_type = 'SALE'), 0) AS sale_kg_std,
  pl.req_pcs - coalesce(sum(m.pcs) FILTER (WHERE m.move_type = 'SALE'), 0) AS bal_to_dispatch_pcs,
  CASE
    WHEN pl.req_pcs > 0 AND coalesce(sum(m.pcs) FILTER (WHERE m.move_type = 'SALE'), 0) >= pl.req_pcs THEN 'DISPATCHED'
    WHEN coalesce(sum(m.pcs) FILTER (WHERE m.move_type = 'SALE'), 0) > 0 THEN 'PART DISPATCHED'
    WHEN coalesce(sum(m.pcs) FILTER (WHERE m.move_type = 'SEGREGATION'), 0) > 0 THEN 'SEGREGATED'
    WHEN coalesce(sum(m.pcs) FILTER (WHERE m.move_type IN ('GAL IN', 'RE-GI IN')), 0) > 0 THEN 'GALVANISED (IN)'
    WHEN coalesce(sum(m.pcs) FILTER (WHERE m.move_type IN ('GAL OUT', 'RE-GI OUT')), 0) > 0 THEN 'AT GALVANISER'
    WHEN coalesce(sum(m.pcs) FILTER (WHERE m.move_type = 'ANIL OUT'), 0) > 0 THEN 'AT ANIL'
    WHEN EXISTS (SELECT 1 FROM pp WHERE pp.kept_id = pl.lg_row_id AND pp.done_pcs > 0) THEN 'IN PRODUCTION'
    ELSE 'NOT STARTED'
  END AS stage
FROM lg_planning_line pl
LEFT JOIN lg_planning p ON p.id = pl.planning_id
LEFT JOIN lg_order o ON o.id = pl.lg_order_id
LEFT JOIN mv m ON m.kept_id = pl.lg_row_id
WHERE NOT EXISTS (SELECT 1 FROM lg_row_flags f WHERE f.lg_row_id = pl.lg_row_id AND (f.duplicate_of IS NOT NULL OR f.excluded_reason IS NOT NULL))
GROUP BY pl.lg_row_id, p.planning_no, o.label, o.order_id;

-- Planned MT per order: duplicate planning lines not counted.
CREATE OR REPLACE VIEW "lg_v_order_summary" AS
SELECT o.id, o.label, o.po_no, o.client, o.state, o.project, o.link_status, o.order_id, o.is_po_number, o.multi_po_cell, o.sources, o.flags,
  o.planning_nos, o.planning_lines, o.po_date,
  (SELECT round(sum(pl.req_kg_std) / 1000, 3) FROM lg_planning_line pl WHERE pl.lg_order_id = o.id AND NOT EXISTS (SELECT 1 FROM lg_row_flags f WHERE f.lg_row_id = pl.lg_row_id AND (f.duplicate_of IS NOT NULL OR f.excluded_reason IS NOT NULL))) AS planned_mt_std,
  o.dispatch_lines, round(o.dispatch_kg / 1000, 3) AS dispatch_mt, o.first_dispatch, o.last_dispatch,
  (SELECT count(*)::int FROM lg_order_mc mc WHERE mc.lg_order_id = o.id) AS mc_count
FROM lg_order o;

-- RM ordered vs received per indent: a duplicate planning line is skipped when it repeats the kept line's
-- RM data (same indent, order kg, received kg) - one carrying its own RM lot still counts.
CREATE OR REPLACE VIEW "lg_v_rm_vs_ordered" AS
SELECT coalesce(i.indent_no, l.stock_category) AS indent, l.stock_category, i.status AS indent_status,
  count(*)::int AS lines, sum(l.rm_order_kg) AS order_kg, sum(l.rm_received_kg) AS received_kg,
  round(coalesce(sum(l.rm_received_kg), 0) - coalesce(sum(l.rm_order_kg), 0), 3) AS diff_kg,
  CASE WHEN sum(l.rm_order_kg) > 0 THEN round((coalesce(sum(l.rm_received_kg), 0) - sum(l.rm_order_kg)) / sum(l.rm_order_kg) * 100, 2) END AS diff_pct
FROM lg_indent_line l
LEFT JOIN lg_indent i ON i.id = l.indent_id
LEFT JOIN lg_row_flags lr ON lr.lg_row_id = l.planning_lg_row_id
LEFT JOIN lg_indent_line k ON lr.duplicate_of IS NOT NULL AND k.planning_lg_row_id = lr.duplicate_of
WHERE lr.excluded_reason IS NULL
  AND (lr.duplicate_of IS NULL OR k.id IS NULL OR (l.indent_raw, l.rm_order_kg, l.rm_received_kg) IS DISTINCT FROM (k.indent_raw, k.rm_order_kg, k.rm_received_kg))
GROUP BY 1, 2, 3;

-- Job worker balance: computed from the S1 movements only. The provisional opening balance came from the
-- derived workbook (tab 17) – shown only while that source is ACTIVE (it is EXCLUDED from 01-12-2026).
CREATE OR REPLACE VIEW "lg_v_jw_balance" AS
WITH mv AS (
  SELECT m.process, m.party_id, coalesce(pm.name, nullif(nullif(m.party_raw, ''), '0'), '(party not entered)') AS party,
    sum(m.pcs) FILTER (WHERE m.direction = 'OUT') AS out_pcs, sum(m.pcs) FILTER (WHERE m.direction = 'IN') AS in_pcs,
    sum(m.kg_legacy) FILTER (WHERE m.direction = 'OUT') AS out_kg, sum(m.kg_legacy) FILTER (WHERE m.direction = 'IN') AS in_kg,
    sum(m.kg_std) FILTER (WHERE m.direction = 'OUT') AS out_kg_std, sum(m.kg_std) FILTER (WHERE m.direction = 'IN') AS in_kg_std,
    max(m.move_date) AS last_move, count(*)::int AS movements
  FROM lg_movement_link m LEFT JOIN party_master pm ON pm.id = m.party_id
  WHERE m.process IS NOT NULL
  GROUP BY 1, 2, 3
), ob AS (
  SELECT CASE b.process WHEN 'RE-GI' THEN 'RE-GALVANISING' WHEN 'GAL' THEN 'GALVANISING' WHEN 'JOB' THEN 'JOB WORK' ELSE b.process END AS process,
    b.party_id, sum(b.balance_pcs) AS ob_pcs, sum(b.balance_kg) AS ob_kg, count(*)::int AS ob_lines,
    count(*) FILTER (WHERE b.status = 'PROVISIONAL')::int AS ob_provisional
  FROM lg_jw_opening_balance b WHERE lg_row_active(b.lg_row_id) GROUP BY 1, 2
)
SELECT mv.process, mv.party_id, mv.party, coalesce(mv.out_pcs, 0) AS out_pcs, coalesce(mv.in_pcs, 0) AS in_pcs,
  coalesce(mv.out_pcs, 0) - coalesce(mv.in_pcs, 0) AS balance_pcs,
  round(coalesce(mv.out_kg, 0) - coalesce(mv.in_kg, 0), 3) AS balance_kg,
  round(coalesce(mv.out_kg_std, 0) - coalesce(mv.in_kg_std, 0), 3) AS balance_kg_std,
  mv.last_move, mv.movements, ob.ob_pcs, ob.ob_kg, ob.ob_lines, ob.ob_provisional
FROM mv LEFT JOIN ob ON ob.process = mv.process AND ob.party_id IS NOT DISTINCT FROM mv.party_id;

-- Replacements for derived-workbook tabs, computed by the app from the S1 / S4 legacy rows:
-- tab 9 "Day-wise movement kg" and tab 30 "Planning-wise status kg".
CREATE OR REPLACE VIEW "lg_v_day_movement" AS
SELECT m.move_date, m.move_type, count(*)::int AS movements, sum(m.pcs) AS pcs, round(sum(m.kg_legacy), 3) AS kg_legacy, round(sum(m.kg_std), 3) AS kg_std
FROM lg_movement_link m
WHERE m.move_date IS NOT NULL AND lg_row_active(m.lg_row_id)
GROUP BY 1, 2;

CREATE OR REPLACE VIEW "lg_v_planning_status" AS
SELECT s.planning_no, min(s.order_label) AS order_label, count(*)::int AS lines,
  round(sum(s.req_kg_std), 3) AS req_kg_std,
  round(sum(CASE WHEN s.req_pcs > 0 THEN s.req_kg_std * least(s.sale_pcs, s.req_pcs) / s.req_pcs END), 3) AS dispatched_kg_std,
  round(sum(CASE WHEN s.req_pcs > 0 THEN s.req_kg_std * greatest(s.gal_out_pcs - s.gal_in_pcs, 0) / s.req_pcs END), 3) AS at_galvaniser_kg_std,
  round(sum(CASE WHEN s.req_pcs > 0 THEN s.req_kg_std * greatest(s.anl_out_pcs - s.anl_in_pcs, 0) / s.req_pcs END), 3) AS at_anil_kg_std,
  round(sum(CASE WHEN s.req_pcs > 0 THEN s.req_kg_std * greatest(s.bal_to_dispatch_pcs, 0) / s.req_pcs END), 3) AS balance_kg_std,
  count(*) FILTER (WHERE s.stage = 'DISPATCHED')::int AS lines_dispatched,
  count(*) FILTER (WHERE s.stage = 'NOT STARTED')::int AS lines_not_started
FROM lg_v_order_stage s
GROUP BY s.planning_no;
