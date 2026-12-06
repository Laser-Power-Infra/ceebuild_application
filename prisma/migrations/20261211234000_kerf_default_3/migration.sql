-- Saw kerf default 3 mm per cut (Puja 06-12-2026, point 7 cutting optimizer). Additive / idempotent:
-- the column default becomes 3 and a plan_settings row still at 0 is moved to 3 (logged in edit-logs).

ALTER TABLE "plan_settings" ALTER COLUMN "kerf_mm" SET DEFAULT 3;

INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
SELECT 'plan_settings', p.id, 'kerf_mm', '0', '3', 'system (migration – Puja 06-12-2026 kerf 3 mm)'
FROM "plan_settings" p
WHERE p.kerf_mm = 0;

UPDATE "plan_settings"
SET kerf_mm = 3, updated_by_name = 'system (migration – Puja 06-12-2026 kerf 3 mm)', updated_at = now()
WHERE kerf_mm = 0;
