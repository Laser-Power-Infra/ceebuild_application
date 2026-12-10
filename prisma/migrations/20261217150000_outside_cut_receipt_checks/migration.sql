-- Outside-cut receipt check for hold point 4.1 (Puja 08-12-2026 brief PART F, backlog 3.10): pieces cut outside
-- (fabrication job work received back IN, or an inward of cut pieces) pass 4.1 by a simple receipt check – mark, pcs,
-- kg, dimension sample as per the QAP check line "Cut length vs drawing" – and become eligible for galvanising OUT.
-- A passed check on an order with a QAP 4.1 checkpoint records a qa_fab_lot_releases row (fab_release_id); a check
-- that is not OK is kept as a record and releases nothing. Voided by Admin with a reason (its release voided too),
-- never deleted. Every save / void is in edit_logs. src/lib/qa/outsideCutCheck.ts, src/modules/qa/server/outsideCut.ts.
-- Additive / idempotent (Admin > Maintenance); before it the panel says to apply this migration, nothing else changes.
CREATE TABLE IF NOT EXISTS outside_cut_receipt_checks (
  id                      serial PRIMARY KEY,
  order_id                int NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  mark_no                 text NOT NULL,
  pcs                     int NOT NULL,
  kg                      numeric(14, 3) NOT NULL,
  std_kg                  numeric(14, 3),
  sample_pcs              int NOT NULL,
  required_sample         int NOT NULL DEFAULT 0,
  min_dev_mm              numeric(8, 2),
  max_dev_mm              numeric(8, 2),
  dimension_ok            boolean NOT NULL,
  passed                  boolean NOT NULL,
  note                    text,
  -- JOB_WORK_IN (outside challan IN line) | CUT_PIECES_INWARD (supplier challan / GRN of cut pieces)
  source_kind             text NOT NULL,
  source_ref              text,
  outside_challan_line_id int,
  fab_release_id          int,
  checked_by_name         text,
  checked_at              timestamptz NOT NULL DEFAULT now(),
  voided_at               timestamptz,
  voided_by_name          text,
  void_reason             text,
  CONSTRAINT outside_cut_receipt_checks_pcs_chk CHECK (pcs > 0 AND sample_pcs > 0 AND sample_pcs <= pcs),
  CONSTRAINT outside_cut_receipt_checks_source_chk CHECK (source_kind IN ('JOB_WORK_IN', 'CUT_PIECES_INWARD'))
);
CREATE INDEX IF NOT EXISTS outside_cut_receipt_checks_order_idx ON outside_cut_receipt_checks (order_id, upper(mark_no));
CREATE INDEX IF NOT EXISTS outside_cut_receipt_checks_line_idx ON outside_cut_receipt_checks (outside_challan_line_id);
