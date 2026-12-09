-- Zinc issued -> galvanising lots, auto mapping (Puja 09-12-2026: "Zinc issued auto mapping to the lot based on zinc
-- ratio decided or fixed at contract level"). src/lib/registers/zincMap.ts, src/modules/registers/server/zincMap.ts.
-- A. zinc_issue_allocations: kg of a zinc issue (zinc_issues) mapped to a lot (OUT challan, galv_challans).
--    AUTO rows are rebuilt on every zinc issue / OUT lot / ratio change (named lot first, then oldest OUT first);
--    MANUAL rows (Admin, reason) are never touched by the auto run.
-- B. galv_lot_zinc_ratio: zinc ratio decided on a lot by Admin with a reason (wins over the GI contract line).
-- Additive / idempotent (can be applied from Admin > Maintenance). Before it the figures are computed but not stored.
CREATE TABLE IF NOT EXISTS zinc_issue_allocations (
  id              serial PRIMARY KEY,
  zinc_issue_id   int NOT NULL REFERENCES zinc_issues(id) ON DELETE CASCADE,
  out_challan_id  int NOT NULL REFERENCES galv_challans(id) ON DELETE CASCADE,
  party_id        int,
  kg              numeric(14,3) NOT NULL,
  basis           text NOT NULL DEFAULT 'AUTO',
  reason          text,
  created_by_name text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT zinc_issue_allocations_basis_chk CHECK (basis IN ('AUTO', 'MANUAL'))
);
CREATE INDEX IF NOT EXISTS zinc_issue_allocations_issue_idx ON zinc_issue_allocations (zinc_issue_id);
CREATE INDEX IF NOT EXISTS zinc_issue_allocations_lot_idx ON zinc_issue_allocations (out_challan_id);
CREATE INDEX IF NOT EXISTS zinc_issue_allocations_party_idx ON zinc_issue_allocations (party_id);

CREATE TABLE IF NOT EXISTS galv_lot_zinc_ratio (
  out_challan_id int PRIMARY KEY REFERENCES galv_challans(id) ON DELETE CASCADE,
  zinc_pct       numeric(6,3) NOT NULL,
  reason         text NOT NULL,
  set_by_name    text,
  set_at         timestamptz NOT NULL DEFAULT now()
);
