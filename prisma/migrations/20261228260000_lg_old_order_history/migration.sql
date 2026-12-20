-- Old supply history (Puja 21-12-2026, "Ceebuild – All Sheets" tab SUPPLY HISTORY – ORDER HISTORY, POs 2004–2016:
-- ordering authority, PO no., date, item, qty, unit, responsible person). Reference only (tender PQ / performance
-- certificates); never live orders. Additive.
CREATE TABLE IF NOT EXISTS "lg_old_order_history" (
  "id" SERIAL PRIMARY KEY,
  "authority" TEXT,
  "po_no" TEXT,
  "po_date" DATE,
  "po_date_raw" TEXT,
  "item" TEXT,
  "qty" DECIMAL(16, 3),
  "unit" TEXT,
  "responsible" TEXT,
  "row_key" TEXT NOT NULL UNIQUE,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
