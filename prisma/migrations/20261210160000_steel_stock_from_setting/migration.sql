-- Opening-stock date as a setting (Puja 06-12-2026): steel Tally-vs-factory comparison and the stock check's
-- "verified" (physical counts from this date) read acc_settings STEEL_STOCK_FROM; the code default is 2026-11-24.
-- Additive / idempotent.
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('STEEL_STOCK_FROM', 'Steel stock – opening-stock date', NULL, '2026-11-24', 'date', false, 'Puja 06-12-2026: steel stock comparison starts here (older documents = before the app, for information); only physical counts on / after this date verify stock (Home steel tile, Stock check)')
ON CONFLICT ("key") DO NOTHING;
