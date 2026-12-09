-- Free stock against open indents (Puja 09-12-2026, maintenance jobs STOCK_TO_INDENTS_0912 / INDENT_BALANCE_0912).
-- A. Approved substitutions live in the EXISTING table section_substitutions (order_id null = all orders,
--    from_key = section the order needs, to_key = section that may be used for it; one way only). Seeded for
--    Lanarsy PO 112 when not there yet: Flat 45x5 may supply Flat 40x5, Angle 75x75x6 may supply Angle 65x65x6.
-- B. plan_settings.stock_match_max_scrap_pct: a stock bar whose scrap would be above this % of its length is not
--    taken (listed as an option). Default 15.
-- Additive / idempotent (can be applied from Admin > Maintenance).
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS stock_match_max_scrap_pct NUMERIC(5,2) DEFAULT 15;
UPDATE plan_settings SET stock_match_max_scrap_pct = 15 WHERE stock_match_max_scrap_pct IS NULL;

WITH po112 AS (
  SELECT id FROM orders WHERE po_number ~ '/112([^0-9]|$)'
  ORDER BY (coalesce(client, '') ILIKE '%lanars%') DESC, id LIMIT 1
), seed(from_k, to_k, note) AS (VALUES
  ('FLAT40X5', 'FLAT45X5', 'Lanarsy PO 112 approval: Flat 45x5 may supply Flat 40x5 (not the reverse)'),
  ('ISA65X65X6', 'ISA75X75X6', 'Lanarsy PO 112 approval: Angle 75x75x6 may supply Angle 65x65x6 (not the reverse)')
), ins AS (
  INSERT INTO section_substitutions (order_id, from_key, to_key, note, created_by_name)
  SELECT po112.id, seed.from_k, seed.to_k, seed.note, 'migration 20261214200000 (Puja 09-12-2026)'
  FROM po112, seed
  WHERE NOT EXISTS (
    SELECT 1 FROM section_substitutions s
    WHERE (s.order_id = po112.id OR s.order_id IS NULL)
      AND upper(regexp_replace(s.from_key, '[^A-Za-z0-9]', '', 'g')) = seed.from_k
      AND upper(regexp_replace(s.to_key, '[^A-Za-z0-9]', '', 'g')) = seed.to_k)
  RETURNING id, order_id, from_key, to_key
)
INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
SELECT 'section_substitutions', ins.id, 'ALL_FIELDS', 'NONE (New Record)', ins.from_key || ' <- ' || ins.to_key || ' (order ' || ins.order_id || ')', 'migration 20261214200000'
FROM ins;
