-- Free stock against open indents (Puja 09-12-2026, maintenance jobs STOCK_TO_INDENTS_0912 / INDENT_BALANCE_0912).
-- A. section_substitutions: an order whose approval allows another section to supply a needed one (need -> use,
--    one way only – never the reverse). Seeded: Lanarsy PO 112 – Flat 45x5 may supply Flat 40x5, Angle 75x75x6 may
--    supply Angle 65x65x6.
-- B. plan_settings.stock_match_max_scrap_pct: a stock bar whose scrap would be above this % of its length is not
--    taken (listed as an option). Default 15.
-- Additive / idempotent (can be applied from Admin > Maintenance). Before it the job uses 15 % and no substitution.
CREATE TABLE IF NOT EXISTS section_substitutions (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  need_section_key TEXT NOT NULL,
  use_section_key TEXT NOT NULL,
  note TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS section_substitutions_uq ON section_substitutions (order_id, need_section_key, use_section_key);

ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS stock_match_max_scrap_pct NUMERIC(5,2) DEFAULT 15;
UPDATE plan_settings SET stock_match_max_scrap_pct = 15 WHERE stock_match_max_scrap_pct IS NULL;

-- Lanarsy PO 112 (po_number containing "/112"; the Lanarsy order first when more than one matches).
WITH po112 AS (
  SELECT id FROM orders WHERE po_number ~ '/112([^0-9]|$)'
  ORDER BY (coalesce(client, '') ILIKE '%lanars%') DESC, id LIMIT 1
)
INSERT INTO section_substitutions (order_id, need_section_key, use_section_key, note, created_by_name)
SELECT po112.id, s.need_k, s.use_k, s.note, 'migration 20261214200000 (Puja 09-12-2026)'
FROM po112, (VALUES
  ('FLAT40X5', 'FLAT45X5', 'Lanarsy PO 112 approval: Flat 45x5 may supply Flat 40x5 (not the reverse)'),
  ('ISA65X65X6', 'ISA75X75X6', 'Lanarsy PO 112 approval: Angle 75x75x6 may supply Angle 65x65x6 (not the reverse)')
) AS s(need_k, use_k, note)
ON CONFLICT (order_id, need_section_key, use_section_key) DO NOTHING;

INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
SELECT 'section_substitutions', x.id, 'ALL_FIELDS', 'NONE (New Record)', x.need_section_key || ' <- ' || x.use_section_key || ' (order ' || x.order_id || ')', 'migration 20261214200000'
FROM section_substitutions x
WHERE x.created_by_name LIKE 'migration 20261214200000%'
  AND NOT EXISTS (SELECT 1 FROM "edit-logs" e WHERE e.table_name = 'section_substitutions' AND e.record_id = x.id);
