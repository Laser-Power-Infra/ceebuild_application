-- Purchases -> orders through the indent (Puja 21-12-2026): every Tally purchase line (section + kg) goes to the indent
-- it was bought for (our PO no. > indent no. > oldest open indent of the section) and that indent's orders. Rebuilt by
-- the Maintenance job PURCHASE_ORDER_MAP; rows by run user (Undo). Additive.
CREATE TABLE IF NOT EXISTS "purchase_order_map" (
  "id" SERIAL PRIMARY KEY,
  "tl_purchase_id" BIGINT NOT NULL,
  "purchase_date" DATE NOT NULL,
  "supplier" TEXT,
  "voucher_no" TEXT,
  "section_key" TEXT NOT NULL,
  "kg" DECIMAL(16, 3) NOT NULL,
  "indent_no" TEXT,
  "order_id" INTEGER,
  "lg_order_id" INTEGER,
  "basis" TEXT NOT NULL,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "purchase_order_map_order" ON "purchase_order_map" ("order_id", "section_key", "purchase_date");
CREATE INDEX IF NOT EXISTS "purchase_order_map_purchase" ON "purchase_order_map" ("tl_purchase_id");
