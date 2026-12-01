-- Legacy load steps 8-13 and 15 (Puja 30-11 "past data - COMPLETE mapping").
-- Additive only. The as-is legacy rows (lg_row / lg_* views) are never changed: these new tables hold the
-- new logic (links to app orders, party master, item master, statuses) and point back to the legacy row id.
-- Built and refreshed by scripts/legacy_history.ts (dry-run first). Parts that need S5 indent, S6 AD report,
-- S7 Power BI export, S10 purchase register or Tally have their target tables here and stay empty
-- ("pending source") until those files are loaded with scripts/legacy_load.ts.
-- No existing table is altered. App orders are LINKED by PO number, never duplicated.

-- Step 8: one record per PO ref seen in the legacy sheets (S4 planning, S1 movement, derived tabs 6 / 21 / 30).
CREATE TABLE IF NOT EXISTS "lg_order" (
  "id" SERIAL PRIMARY KEY,
  "po_key" TEXT NOT NULL,
  "po_no" TEXT NOT NULL,
  "po_spellings" TEXT[] NOT NULL DEFAULT '{}',
  "is_po_number" BOOLEAN NOT NULL DEFAULT true,
  "po_date" DATE,
  "po_date_raw" TEXT,
  "party_id" INTEGER REFERENCES "party_master" ("id"),
  "client" TEXT,
  "state" TEXT,
  "project" TEXT,
  "label" TEXT NOT NULL,
  "work_type" TEXT,
  "del_address" TEXT,
  "tally_so_no" TEXT,
  "order_id" INTEGER REFERENCES "orders" ("id") ON DELETE SET NULL,
  "link_status" TEXT NOT NULL DEFAULT 'LEGACY_ONLY',
  "sources" TEXT[] NOT NULL DEFAULT '{}',
  "planning_nos" TEXT[] NOT NULL DEFAULT '{}',
  "multi_po_cell" BOOLEAN NOT NULL DEFAULT false,
  "planning_lines" INTEGER NOT NULL DEFAULT 0,
  "dispatch_lines" INTEGER NOT NULL DEFAULT 0,
  "dispatch_kg" DECIMAL(16, 3),
  "first_dispatch" DATE,
  "last_dispatch" DATE,
  "flags" TEXT[] NOT NULL DEFAULT '{}',
  "lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "lg_order_link_chk" CHECK ("link_status" IN ('LINKED_APP_ORDER', 'LEGACY_ONLY'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_order_po_key" ON "lg_order" ("po_key");
CREATE INDEX IF NOT EXISTS "lg_order_order_idx" ON "lg_order" ("order_id");

-- MC (material clearance) per PO and planning, as in S4 PARTY_MC NO / MC_DATE / MC_QTY.
CREATE TABLE IF NOT EXISTS "lg_order_mc" (
  "id" SERIAL PRIMARY KEY,
  "lg_order_id" INTEGER NOT NULL REFERENCES "lg_order" ("id") ON DELETE CASCADE,
  "planning_no" TEXT NOT NULL DEFAULT '',
  "mc_no" TEXT NOT NULL,
  "mc_date" DATE,
  "mc_date_raw" TEXT,
  "mc_qty" DECIMAL(16, 3),
  "mc_qty_raw" TEXT,
  "lg_row_id" BIGINT REFERENCES "lg_row" ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_order_mc_key" ON "lg_order_mc" ("lg_order_id", "planning_no", "mc_no");

-- Planning no (S4 PLANING NO) with its date / qty and the derived tab 30 status kg. "Kg at galvaniser now" is a
-- provisional WIP at the job worker until physically confirmed.
CREATE TABLE IF NOT EXISTS "lg_planning" (
  "id" SERIAL PRIMARY KEY,
  "planning_no" TEXT NOT NULL,
  "planning_date" DATE,
  "planning_qty" DECIMAL(16, 3),
  "planning_qty_raw" TEXT,
  "lines" INTEGER NOT NULL DEFAULT 0,
  "status_kg" JSONB,
  "kg_at_galvaniser_now" DECIMAL(16, 3),
  "wip_status" TEXT,
  "status_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_planning_no_key" ON "lg_planning" ("planning_no");

CREATE TABLE IF NOT EXISTS "lg_planning_orders" (
  "planning_id" INTEGER NOT NULL REFERENCES "lg_planning" ("id") ON DELETE CASCADE,
  "lg_order_id" INTEGER NOT NULL REFERENCES "lg_order" ("id") ON DELETE CASCADE,
  "register_lot_id" INTEGER REFERENCES "register_planning_lots" ("id") ON DELETE SET NULL,
  "source" TEXT NOT NULL,
  PRIMARY KEY ("planning_id", "lg_order_id")
);

-- Planning line = one S4 row (PLANING NO + BOM SLNO), the hub every history row links to.
CREATE TABLE IF NOT EXISTS "lg_planning_line" (
  "lg_row_id" BIGINT PRIMARY KEY REFERENCES "lg_row" ("id"),
  "planning_key" TEXT NOT NULL,
  "planning_id" INTEGER REFERENCES "lg_planning" ("id"),
  "bom_sl_no" TEXT,
  "lg_order_id" INTEGER REFERENCES "lg_order" ("id"),
  "po_raw" TEXT,
  "po_count" INTEGER NOT NULL DEFAULT 0,
  "item_id" INTEGER REFERENCES "item_master" ("id"),
  "mark_no" TEXT,
  "section_key" TEXT,
  "length_mm" DECIMAL(12, 2),
  "finish" TEXT,
  "req_pcs" DECIMAL(16, 3),
  "std_unit_wt_kg" DECIMAL(14, 3),
  "req_kg_std" DECIMAL(16, 3),
  "required_date" DATE,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "lg_planning_line_key_idx" ON "lg_planning_line" ("planning_key");
CREATE INDEX IF NOT EXISTS "lg_planning_line_order_idx" ON "lg_planning_line" ("lg_order_id");

-- Step 9: indent (CIND no) and indent / PO / receipt / debit lines. S4 carries CIND no, RM order kg and RM
-- received kg per planning line (loaded now). Order pcs, supplier, PO, rate, receipt date and debit come from
-- S5 / S7 / S10 (pending source). The app's rm_indents / rm_receipts need an app order, bar plans and lots,
-- so they cannot hold this history: it stays here, linked to the planning line.
CREATE TABLE IF NOT EXISTS "lg_indent" (
  "id" SERIAL PRIMARY KEY,
  "indent_no" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING_S5',
  "s5_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_indent_no_key" ON "lg_indent" ("indent_no");

CREATE TABLE IF NOT EXISTS "lg_indent_line" (
  "id" SERIAL PRIMARY KEY,
  "source" TEXT NOT NULL,
  "indent_id" INTEGER REFERENCES "lg_indent" ("id"),
  "stock_category" TEXT NOT NULL,
  "indent_raw" TEXT,
  "planning_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "s5_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "section_key" TEXT,
  "rm_order_length_mm" DECIMAL(12, 2),
  "rm_order_kg" DECIMAL(16, 3),
  "rm_received_length_mm" DECIMAL(12, 2),
  "rm_received_kg" DECIMAL(16, 3),
  "order_pcs" DECIMAL(16, 3),
  "supplier_party_id" INTEGER REFERENCES "party_master" ("id"),
  "supplier_raw" TEXT,
  "po_no" TEXT,
  "po_rate" DECIMAL(14, 4),
  "del_schedule" TEXT,
  "received_date" DATE,
  "supplier_length_mm" DECIMAL(12, 2),
  "debit_diff_kg" DECIMAL(16, 3),
  "debit_scrap_rate" DECIMAL(14, 4),
  "debit_rate_diff" DECIMAL(14, 4),
  "debit_value_legacy" DECIMAL(16, 2),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "lg_indent_line_cat_chk" CHECK ("stock_category" IN ('INDENT', 'OLD STOCK', 'OLD RM', 'HOLD', 'OTHER', 'NONE'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_indent_line_plan_key" ON "lg_indent_line" ("planning_lg_row_id");
CREATE UNIQUE INDEX IF NOT EXISTS "lg_indent_line_s5_key" ON "lg_indent_line" ("s5_lg_row_id");
CREATE INDEX IF NOT EXISTS "lg_indent_line_indent_idx" ON "lg_indent_line" ("indent_id");

-- Step 10: job orders (S5 job stages: party, process, rate, job PO - pending S5) and job cards (S4 job columns).
CREATE TABLE IF NOT EXISTS "lg_job_order" (
  "id" SERIAL PRIMARY KEY,
  "s5_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "stage" INTEGER NOT NULL DEFAULT 1,
  "party_id" INTEGER REFERENCES "party_master" ("id"),
  "party_raw" TEXT,
  "process" TEXT,
  "rate" DECIMAL(14, 4),
  "job_po_no" TEXT,
  "target_date" DATE,
  "return_date" DATE,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_job_order_s5_key" ON "lg_job_order" ("s5_lg_row_id", "stage");

CREATE TABLE IF NOT EXISTS "lg_job_card" (
  "id" SERIAL PRIMARY KEY,
  "planning_lg_row_id" BIGINT NOT NULL REFERENCES "lg_row" ("id"),
  "planning_key" TEXT NOT NULL,
  "party_id" INTEGER REFERENCES "party_master" ("id"),
  "party_raw" TEXT,
  "issue_date" DATE,
  "target_date" DATE,
  "return_date" DATE,
  "card_link" TEXT,
  "job_order_id" INTEGER REFERENCES "lg_job_order" ("id"),
  "status" TEXT NOT NULL,
  "turnaround_days" INTEGER,
  "late_days" INTEGER,
  "as_of" DATE,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_job_card_plan_key" ON "lg_job_card" ("planning_lg_row_id");
CREATE INDEX IF NOT EXISTS "lg_job_card_party_idx" ON "lg_job_card" ("party_id");

-- Step 11: movement history (S1, later S6 IN-OUT / OUT) linked to planning line, item, party, order, challan.
-- History only: new movements are entered in the app.
CREATE TABLE IF NOT EXISTS "lg_movement_link" (
  "lg_row_id" BIGINT PRIMARY KEY REFERENCES "lg_row" ("id"),
  "source" TEXT NOT NULL,
  "legacy_id" TEXT,
  "move_date" DATE,
  "challan_no" TEXT,
  "move_type" TEXT NOT NULL,
  "process" TEXT,
  "direction" TEXT,
  "planning_key" TEXT,
  "planning_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "item_id" INTEGER REFERENCES "item_master" ("id"),
  "party_id" INTEGER REFERENCES "party_master" ("id"),
  "party_raw" TEXT,
  "po_raw" TEXT,
  "lg_order_id" INTEGER REFERENCES "lg_order" ("id"),
  "pcs" DECIMAL(16, 3),
  "kg_legacy" DECIMAL(16, 3),
  "kg_std" DECIMAL(16, 3),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "lg_movement_link_plan_idx" ON "lg_movement_link" ("planning_lg_row_id");
CREATE INDEX IF NOT EXISTS "lg_movement_link_party_idx" ON "lg_movement_link" ("party_id", "process");
CREATE INDEX IF NOT EXISTS "lg_movement_link_order_idx" ON "lg_movement_link" ("lg_order_id");

-- Step 12: production done per process per planning line (S4 CUTTING ... PACKING, DRILLING, HIT BENDING).
-- History only: new production is entered only in the Daily Production Entry.
CREATE TABLE IF NOT EXISTS "lg_production_progress" (
  "planning_lg_row_id" BIGINT NOT NULL REFERENCES "lg_row" ("id"),
  "process" TEXT NOT NULL,
  "done_pcs" DECIMAL(16, 3),
  "done_kg" DECIMAL(16, 3),
  "pcs_raw" TEXT,
  "kg_raw" TEXT,
  "tbc" BOOLEAN NOT NULL DEFAULT false,
  "req_pcs" DECIMAL(16, 3),
  "seq" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY ("planning_lg_row_id", "process")
);

-- Step 13: inspection offer / done / DI flags per planning line (S4), dispatch lines (S1 SALE + derived tab 6),
-- proforma invoices (S6 PI - pending) and freight per dispatch (S7 FREIGHT_HISTORY - pending, used only for
-- difference rule D27, never for the live freight lane master).
CREATE TABLE IF NOT EXISTS "lg_inspection_flag" (
  "planning_lg_row_id" BIGINT PRIMARY KEY REFERENCES "lg_row" ("id"),
  "offer" TEXT,
  "done" TEXT,
  "di" TEXT,
  "offer_raw" TEXT,
  "done_raw" TEXT,
  "di_raw" TEXT,
  "dispatched_pcs" DECIMAL(16, 3),
  "flags" TEXT[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS "lg_dispatch" (
  "lg_row_id" BIGINT PRIMARY KEY REFERENCES "lg_row" ("id"),
  "derived_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "dispatch_date" DATE,
  "challan_no" TEXT,
  "customer_party_id" INTEGER REFERENCES "party_master" ("id"),
  "customer_raw" TEXT,
  "po_raw" TEXT,
  "lg_order_id" INTEGER REFERENCES "lg_order" ("id"),
  "order_id" INTEGER REFERENCES "orders" ("id") ON DELETE SET NULL,
  "status" TEXT NOT NULL,
  "suggested_po" TEXT,
  "planning_key" TEXT,
  "planning_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "item_id" INTEGER REFERENCES "item_master" ("id"),
  "store" TEXT,
  "consignee" TEXT,
  "pcs" DECIMAL(16, 3),
  "kg_legacy" DECIMAL(16, 3),
  "kg_std" DECIMAL(16, 3),
  "pi_status" TEXT NOT NULL DEFAULT 'PENDING_S6',
  "freight_status" TEXT NOT NULL DEFAULT 'PENDING_S7',
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "lg_dispatch_status_chk" CHECK ("status" IN ('MATCHED_APP_ORDER', 'MATCHED_PAST_ORDER', 'PO_TO_BE_UPDATED'))
);
CREATE INDEX IF NOT EXISTS "lg_dispatch_order_idx" ON "lg_dispatch" ("lg_order_id");
CREATE INDEX IF NOT EXISTS "lg_dispatch_app_order_idx" ON "lg_dispatch" ("order_id");

CREATE TABLE IF NOT EXISTS "lg_proforma_invoice" (
  "id" SERIAL PRIMARY KEY,
  "s6_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "pi_no" TEXT,
  "pi_date" DATE,
  "buyer_order_no" TEXT,
  "lg_order_id" INTEGER REFERENCES "lg_order" ("id"),
  "party_id" INTEGER REFERENCES "party_master" ("id"),
  "material" TEXT,
  "wt_kg" DECIMAL(16, 3),
  "rate" DECIMAL(14, 4),
  "igst" DECIMAL(16, 2),
  "amount" DECIMAL(16, 2),
  "destination" TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_proforma_invoice_s6_key" ON "lg_proforma_invoice" ("s6_lg_row_id");

CREATE TABLE IF NOT EXISTS "lg_freight" (
  "id" SERIAL PRIMARY KEY,
  "s7_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "fo_no" TEXT,
  "fo_date" DATE,
  "our_doc_no" TEXT,
  "dispatch_lg_row_id" BIGINT REFERENCES "lg_row" ("id"),
  "from_location" TEXT,
  "to_location" TEXT,
  "vehicle_no" TEXT,
  "truck_type" TEXT,
  "net_wt_kg" DECIMAL(16, 3),
  "rate" DECIMAL(14, 4),
  "freight_value" DECIMAL(16, 2),
  "distance_km" DECIMAL(10, 2)
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_freight_s7_key" ON "lg_freight" ("s7_lg_row_id");

-- Job-work opening balance, mark-wise as on 20-11-2026 (derived tab 17). Provisional until physically
-- confirmed with the galvaniser / job worker. Negative balances are not loaded (listed as exceptions).
CREATE TABLE IF NOT EXISTS "lg_jw_opening_balance" (
  "id" SERIAL PRIMARY KEY,
  "lg_row_id" BIGINT NOT NULL REFERENCES "lg_row" ("id"),
  "as_on" DATE NOT NULL,
  "process" TEXT NOT NULL,
  "party_id" INTEGER REFERENCES "party_master" ("id"),
  "party_raw" TEXT,
  "planning_no" TEXT,
  "po_raw" TEXT,
  "lg_order_id" INTEGER REFERENCES "lg_order" ("id"),
  "mark_no" TEXT,
  "section" TEXT,
  "length_mm" DECIMAL(12, 2),
  "item_id" INTEGER REFERENCES "item_master" ("id"),
  "balance_pcs" DECIMAL(16, 3),
  "balance_kg" DECIMAL(16, 3),
  "status" TEXT NOT NULL DEFAULT 'PROVISIONAL',
  "confirmed_pcs" DECIMAL(16, 3),
  "confirmed_by" TEXT,
  "confirmed_at" TIMESTAMPTZ,
  "remarks" TEXT,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "lg_jw_opening_balance_status_chk" CHECK ("status" IN ('PROVISIONAL', 'CONFIRMED', 'DIFFERS'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "lg_jw_opening_balance_row_key" ON "lg_jw_opening_balance" ("lg_row_id");

-- Step 15: new-logic views.
-- Standard vs legacy unit weight per item (std always calculated).
CREATE OR REPLACE VIEW "lg_v_std_weights" AS
SELECT i.id AS item_id, i.item_code, i.mark_no, i.rm_type, i.section_label, i.length_mm, i.std_kg_per_m, i.std_unit_wt_kg, i.legacy_unit_wt_kg,
  CASE WHEN i.std_unit_wt_kg > 0 AND i.legacy_unit_wt_kg IS NOT NULL THEN round((i.legacy_unit_wt_kg - i.std_unit_wt_kg) / i.std_unit_wt_kg * 100, 2) END AS diff_pct,
  i.status
FROM "item_master_std" i;

-- Order status by stage per planning line: requirement, production done (S4) and movement stages (S1).
CREATE OR REPLACE VIEW "lg_v_order_stage" AS
SELECT pl.lg_row_id, pl.planning_key, p.planning_no, pl.bom_sl_no, pl.lg_order_id, o.label AS order_label, o.order_id, pl.mark_no, pl.item_id, pl.finish,
  pl.req_pcs, pl.req_kg_std,
  (SELECT pp.done_pcs FROM lg_production_progress pp WHERE pp.planning_lg_row_id = pl.lg_row_id AND pp.process = 'CUTTING') AS cut_pcs,
  (SELECT pp.done_pcs FROM lg_production_progress pp WHERE pp.planning_lg_row_id = pl.lg_row_id AND pp.process = 'PACKING') AS packed_pcs,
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
    WHEN EXISTS (SELECT 1 FROM lg_production_progress pp WHERE pp.planning_lg_row_id = pl.lg_row_id AND pp.done_pcs > 0) THEN 'IN PRODUCTION'
    ELSE 'NOT STARTED'
  END AS stage
FROM lg_planning_line pl
LEFT JOIN lg_planning p ON p.id = pl.planning_id
LEFT JOIN lg_order o ON o.id = pl.lg_order_id
LEFT JOIN lg_movement_link m ON m.planning_lg_row_id = pl.lg_row_id
GROUP BY pl.lg_row_id, p.planning_no, o.label, o.order_id;

-- Job worker / galvaniser balance per process and party from the S1 movements (out - in), with the
-- provisional mark-wise opening balance of 20-11-2026 (derived tab 17) beside it.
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
  FROM lg_jw_opening_balance b GROUP BY 1, 2
)
SELECT mv.process, mv.party_id, mv.party, coalesce(mv.out_pcs, 0) AS out_pcs, coalesce(mv.in_pcs, 0) AS in_pcs,
  coalesce(mv.out_pcs, 0) - coalesce(mv.in_pcs, 0) AS balance_pcs,
  round(coalesce(mv.out_kg, 0) - coalesce(mv.in_kg, 0), 3) AS balance_kg,
  round(coalesce(mv.out_kg_std, 0) - coalesce(mv.in_kg_std, 0), 3) AS balance_kg_std,
  mv.last_move, mv.movements, ob.ob_pcs, ob.ob_kg, ob.ob_lines, ob.ob_provisional
FROM mv LEFT JOIN ob ON ob.process = mv.process AND ob.party_id IS NOT DISTINCT FROM mv.party_id;

-- RM received vs ordered per indent (CIND) and per stock category (S4 now, S5 lines added when loaded).
CREATE OR REPLACE VIEW "lg_v_rm_vs_ordered" AS
SELECT coalesce(i.indent_no, l.stock_category) AS indent, l.stock_category, i.status AS indent_status,
  count(*)::int AS lines, sum(l.rm_order_kg) AS order_kg, sum(l.rm_received_kg) AS received_kg,
  round(coalesce(sum(l.rm_received_kg), 0) - coalesce(sum(l.rm_order_kg), 0), 3) AS diff_kg,
  CASE WHEN sum(l.rm_order_kg) > 0 THEN round((coalesce(sum(l.rm_received_kg), 0) - sum(l.rm_order_kg)) / sum(l.rm_order_kg) * 100, 2) END AS diff_pct
FROM lg_indent_line l LEFT JOIN lg_indent i ON i.id = l.indent_id
GROUP BY 1, 2, 3;

-- Job turnaround per job worker (S4 job cards, S5 job return schedule added when loaded).
CREATE OR REPLACE VIEW "lg_v_job_turnaround" AS
SELECT j.party_id, coalesce(pm.name, nullif(j.party_raw, ''), '(not entered)') AS party, count(*)::int AS cards,
  count(*) FILTER (WHERE j.status IN ('RETURNED', 'RETURNED_LATE'))::int AS returned,
  count(*) FILTER (WHERE j.status = 'RETURNED_LATE')::int AS returned_late,
  count(*) FILTER (WHERE j.status = 'OPEN')::int AS open,
  count(*) FILTER (WHERE j.status = 'OPEN_PAST_TARGET')::int AS open_past_target,
  round(avg(j.turnaround_days), 1) AS avg_turnaround_days,
  max(j.turnaround_days) AS max_turnaround_days,
  round(avg(j.late_days) FILTER (WHERE j.status = 'RETURNED_LATE'), 1) AS avg_late_days,
  min(j.issue_date) AS first_issue, max(j.issue_date) AS last_issue
FROM lg_job_card j LEFT JOIN party_master pm ON pm.id = j.party_id
GROUP BY 1, 2;

-- Order (PO) summary: planned vs dispatched, with the app order link.
CREATE OR REPLACE VIEW "lg_v_order_summary" AS
SELECT o.id, o.label, o.po_no, o.client, o.state, o.project, o.link_status, o.order_id, o.is_po_number, o.multi_po_cell, o.sources, o.flags,
  o.planning_nos, o.planning_lines, o.po_date,
  (SELECT round(sum(pl.req_kg_std) / 1000, 3) FROM lg_planning_line pl WHERE pl.lg_order_id = o.id) AS planned_mt_std,
  o.dispatch_lines, round(o.dispatch_kg / 1000, 3) AS dispatch_mt, o.first_dispatch, o.last_dispatch,
  (SELECT count(*)::int FROM lg_order_mc mc WHERE mc.lg_order_id = o.id) AS mc_count
FROM lg_order o;
