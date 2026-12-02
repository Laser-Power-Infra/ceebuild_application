-- Puja 01-12-2026 (mails 10, 12 msg 4, 13 msg 6 items 8, 15, 18, 19, 24, 25). Additive only.

-- 1. Galvanising lots: an OUT challan is a lot, IN challans (trips) are linked to their OUT challan(s)
--    with the black kg returned and the galvanised kg received per link (many-to-many).
ALTER TABLE "galv_challans" ADD COLUMN IF NOT EXISTS "contract_zinc_pct" DECIMAL(6, 3);
CREATE TABLE IF NOT EXISTS "galv_lot_links" (
  "id" SERIAL PRIMARY KEY,
  "out_challan_id" INTEGER NOT NULL REFERENCES "galv_challans" ("id") ON DELETE CASCADE,
  "in_challan_id" INTEGER NOT NULL REFERENCES "galv_challans" ("id") ON DELETE CASCADE,
  "black_kg" DECIMAL(14, 3) NOT NULL,
  "galv_kg" DECIMAL(14, 3),
  "pieces" INTEGER,
  "remarks" TEXT,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "galv_lot_links_kg_chk" CHECK ("black_kg" > 0 AND ("galv_kg" IS NULL OR "galv_kg" > 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS "galv_lot_links_pair_key" ON "galv_lot_links" ("out_challan_id", "in_challan_id");
CREATE INDEX IF NOT EXISTS "galv_lot_links_in_idx" ON "galv_lot_links" ("in_challan_id");

-- 2. Zinc issued by us to a galvaniser (zinc is supplied by Ceebuild, labour billed separately).
CREATE TABLE IF NOT EXISTS "zinc_issues" (
  "id" SERIAL PRIMARY KEY,
  "issue_date" DATE NOT NULL,
  "party_id" INTEGER NOT NULL REFERENCES "party_master" ("id"),
  "kg" DECIMAL(14, 3) NOT NULL,
  "rate" DECIMAL(12, 2),
  "out_challan_id" INTEGER REFERENCES "galv_challans" ("id") ON DELETE SET NULL,
  "lot_ref" TEXT,
  "doc_no" TEXT,
  "remarks" TEXT,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "zinc_issues_kg_chk" CHECK ("kg" <> 0)
);
CREATE INDEX IF NOT EXISTS "zinc_issues_party_idx" ON "zinc_issues" ("party_id", "issue_date");

-- 3. Customer PO confirmed for a legacy dispatch line with status PO_TO_BE_UPDATED (lg_row / lg_dispatch untouched).
CREATE TABLE IF NOT EXISTS "lg_dispatch_po_confirm" (
  "lg_row_id" BIGINT PRIMARY KEY REFERENCES "lg_row" ("id"),
  "po_no" TEXT NOT NULL,
  -- SUGGESTED (planning PO accepted) | ENTERED (typed)
  "source" TEXT NOT NULL,
  "lg_order_id" INTEGER REFERENCES "lg_order" ("id"),
  "order_id" INTEGER REFERENCES "orders" ("id") ON DELETE SET NULL,
  "note" TEXT,
  "confirmed_by_name" TEXT,
  "confirmed_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "lg_dispatch_po_confirm_src_chk" CHECK ("source" IN ('SUGGESTED', 'ENTERED'))
);
CREATE INDEX IF NOT EXISTS "lg_dispatch_po_confirm_order_idx" ON "lg_dispatch_po_confirm" ("order_id");

-- Dispatch lines with the confirmed PO applied (views / reports read this, never lg_dispatch alone).
CREATE OR REPLACE VIEW "lg_v_dispatch" AS
SELECT x.*,
  c.po_no AS confirmed_po,
  c.source AS confirm_source,
  c.confirmed_by_name,
  c.confirmed_at,
  CASE WHEN x.status = 'PO_TO_BE_UPDATED' AND c.lg_row_id IS NOT NULL THEN 'PO_CONFIRMED' ELSE x.status END AS eff_status,
  coalesce(x.po_raw, c.po_no) AS eff_po,
  coalesce(x.lg_order_id, c.lg_order_id) AS eff_lg_order_id,
  coalesce(x.order_id, c.order_id) AS eff_order_id
FROM lg_dispatch x
LEFT JOIN lg_dispatch_po_confirm c ON c.lg_row_id = x.lg_row_id;

-- 4. Short-closed orders use orders.cancel_status = 'SHORT_CLOSED' (reason in cancel_note, by, date).
--    Dormant open orders: the decision per order (app or legacy lg_order) is kept here.
CREATE TABLE IF NOT EXISTS "order_status_reviews" (
  "id" SERIAL PRIMARY KEY,
  -- APP (orders.id) | LEGACY (lg_order.id)
  "scope" TEXT NOT NULL,
  "ref_id" INTEGER NOT NULL,
  -- LIVE | SHORT_CLOSED | CANCELLED
  "decision" TEXT NOT NULL,
  "reason" TEXT,
  "decided_by_name" TEXT,
  "decided_on" DATE NOT NULL DEFAULT CURRENT_DATE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "order_status_reviews_chk" CHECK ("scope" IN ('APP', 'LEGACY') AND "decision" IN ('LIVE', 'SHORT_CLOSED', 'CANCELLED'))
);
CREATE INDEX IF NOT EXISTS "order_status_reviews_ref_idx" ON "order_status_reviews" ("scope", "ref_id", "id");

-- 5. Customer master = party_master (party type Customer) + contacts, dockets / orders linked by party.
CREATE TABLE IF NOT EXISTS "party_contacts" (
  "id" SERIAL PRIMARY KEY,
  "party_id" INTEGER NOT NULL REFERENCES "party_master" ("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "designation" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "whatsapp" TEXT,
  "is_primary" BOOLEAN NOT NULL DEFAULT false,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "remarks" TEXT,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "party_contacts_party_idx" ON "party_contacts" ("party_id");
ALTER TABLE "docket-party-name" ADD COLUMN IF NOT EXISTS "customer_party_id" INTEGER REFERENCES "party_master" ("id");
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "customer_party_id" INTEGER REFERENCES "party_master" ("id");
CREATE INDEX IF NOT EXISTS "docket_customer_party_idx" ON "docket-party-name" ("customer_party_id");
CREATE INDEX IF NOT EXISTS "orders_customer_party_idx" ON "orders" ("customer_party_id");

-- 6. Contractor quality: rework against the responsible fabrication contractor, allowed scrap / rejection %
--    per contractor and the actual scrap / rejection booked per period (D29).
ALTER TABLE "rework_orders" ADD COLUMN IF NOT EXISTS "contractor_party_id" INTEGER REFERENCES "party_master" ("id");
CREATE INDEX IF NOT EXISTS "rework_orders_contractor_idx" ON "rework_orders" ("contractor_party_id");
ALTER TABLE "party_master" ADD COLUMN IF NOT EXISTS "allowed_scrap_pct" DECIMAL(6, 3);
ALTER TABLE "party_master" ADD COLUMN IF NOT EXISTS "allowed_rejection_pct" DECIMAL(6, 3);
CREATE TABLE IF NOT EXISTS "contractor_scrap_entries" (
  "id" SERIAL PRIMARY KEY,
  "party_id" INTEGER NOT NULL REFERENCES "party_master" ("id"),
  "period_from" DATE NOT NULL,
  "period_to" DATE NOT NULL,
  "order_id" INTEGER REFERENCES "orders" ("id") ON DELETE SET NULL,
  "input_kg" DECIMAL(14, 3) NOT NULL,
  "scrap_kg" DECIMAL(14, 3) NOT NULL DEFAULT 0,
  "rejection_kg" DECIMAL(14, 3) NOT NULL DEFAULT 0,
  "source" TEXT,
  "remarks" TEXT,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "contractor_scrap_entries_chk" CHECK ("input_kg" > 0 AND "scrap_kg" >= 0 AND "rejection_kg" >= 0 AND "period_to" >= "period_from")
);
CREATE INDEX IF NOT EXISTS "contractor_scrap_entries_party_idx" ON "contractor_scrap_entries" ("party_id", "period_from");

-- 7. Machine master: manpower, processes, capacity and the breakdown log.
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "operators_per_shift" INTEGER;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "helpers_per_shift" INTEGER;
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "processes" TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "capacity_qty" DECIMAL(14, 3);
ALTER TABLE "machines" ADD COLUMN IF NOT EXISTS "capacity_unit" TEXT;
CREATE TABLE IF NOT EXISTS "machine_breakdowns" (
  "id" SERIAL PRIMARY KEY,
  "machine_id" INTEGER NOT NULL REFERENCES "machines" ("id") ON DELETE CASCADE,
  "from_at" TIMESTAMPTZ NOT NULL,
  "to_at" TIMESTAMPTZ,
  "reason" TEXT NOT NULL,
  "action_taken" TEXT,
  "remarks" TEXT,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "machine_breakdowns_chk" CHECK ("to_at" IS NULL OR "to_at" >= "from_at")
);
CREATE INDEX IF NOT EXISTS "machine_breakdowns_machine_idx" ON "machine_breakdowns" ("machine_id", "from_at")
