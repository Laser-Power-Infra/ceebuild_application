-- BOM check alert mails go to Satya, not Puja (Puja 09-12-2026). Separate from bom_check_approver_email, which also
-- receives the held-offer mails and the daily offer summary (money – stays with Puja). Additive, idempotent.
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS bom_check_alert_email TEXT;
UPDATE plan_settings SET bom_check_alert_email = 'satya.nayak@ceebuildcompany.com' WHERE id = 1 AND bom_check_alert_email IS NULL;
