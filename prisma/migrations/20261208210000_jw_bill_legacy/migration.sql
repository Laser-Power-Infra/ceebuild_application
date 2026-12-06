-- Job-work Bill Check from legacy data (Puja 06-12-2026): settings for the legacy match (bill date − window, weight
-- tolerance stays JOB_BILL_QTY_TOL_PCT) and the AI ranking cap. Links are fix_records (list jwbill), no new table.
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('JW_LEGACY_WINDOW_DAYS', 'Job-work bill – legacy receipts window before the bill date', 60, NULL, 'days', false, 'Puja 06-12-2026: Tally T06 bill matched to receipts of the same party dated bill date − this many days … bill date, weight within JOB_BILL_QTY_TOL_PCT'),
  ('JW_RATE_RISE_TOL_PCT', 'Job-work bill – rate rise shown above', 1, NULL, '%', false, 'Puja 06-12-2026: bill rate (Rs/kg) of a party + process higher than its earlier bill by more than this % shows in the rate-increase tile')
ON CONFLICT ("key") DO NOTHING;
