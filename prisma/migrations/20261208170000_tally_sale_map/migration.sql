-- Tally sales vouchers with a generic steel item (Puja 06-12-2026): the item sold is mapped app invoice -> dispatch /
-- DI -> packing & weight list -> order item / drawing. When the invoice no. does not match, Billing / Dispatch links
-- the voucher to the app invoice by hand; the link is kept here. Additive only.
CREATE TABLE IF NOT EXISTS tally_sale_map (
  id             SERIAL PRIMARY KEY,
  tl_sales_guid  TEXT NOT NULL,
  invoice_id     INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  set_by_name    TEXT,
  set_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS tally_sale_map_guid ON tally_sale_map (tl_sales_guid);
