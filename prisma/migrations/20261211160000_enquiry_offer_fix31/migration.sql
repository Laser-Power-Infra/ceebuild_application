-- Fix 31 (Puja 06-12-2026): enquiries / offers. Additive / idempotent (can be applied from Admin › Maintenance).
--
-- A) "Keep open" in the Regret? batch list: the enquiry is not auto-closed as lost (and not listed again) before
--    keep_until (today + plan_settings.enquiry_auto_lost_days when chosen). One row per enquiry, overwritten on a new
--    choice; every choice is in edit_logs.
CREATE TABLE IF NOT EXISTS enquiry_keep_open (
  intake_id  INTEGER PRIMARY KEY,
  keep_until DATE NOT NULL,
  reason     TEXT,
  by_name    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- B) One docket number = one enquiry. Docket numbers themselves are already unique
--    ("docket-party-name_docket_no_qtn_no_key"). A docket is CREATED by one enquiry only: the partial unique index is
--    added only when the existing data allows it (otherwise the Enquiries page lists the docket for the Admin, who
--    gives one enquiry its own number; the index is then added by re-running this migration).
DO $$
BEGIN
  IF to_regclass('enquiry_intakes_created_docket_key') IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM enquiry_intakes
       WHERE status = 'CREATED' AND docket_id IS NOT NULL
       GROUP BY docket_id HAVING count(*) > 1
     ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS enquiry_intakes_created_docket_key ON enquiry_intakes (docket_id) WHERE status = 'CREATED' AND docket_id IS NOT NULL;
  END IF;
END $$;
