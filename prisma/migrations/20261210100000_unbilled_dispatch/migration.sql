-- Executed orders + Unbilled dispatch check (Puja 06-12-2026). Additive only; decisions are fix_records of list
-- "unbilled" (no new table). Weight tolerance = recon_settings.qty_tol_pct (1 %).
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('UNBILLED_INVOICE_DAYS', 'Unbilled dispatch – sales invoice window after the OUT', 15, NULL, 'days', false, 'Puja 06-12-2026: an OUT is billed by a Tally sales invoice of the same party dated the OUT date … + this many days (item / size, weight within recon qty tolerance)'),
  ('UNBILLED_RETURN_DAYS', 'Unbilled dispatch – return / job-work receipt window after the OUT', 60, NULL, 'days', false, 'Puja 06-12-2026: material sent to a galvaniser / job worker / group company is closed by its return within this many days'),
  ('UNBILLED_AWAIT_DAYS', 'Unbilled dispatch – "Awaiting bill" (amber) up to', 7, NULL, 'days', false, 'Puja 06-12-2026: unmatched OUTs up to this age are amber "Awaiting bill"; older = red "Unbilled dispatch – check" (Accounts + Dispatch)'),
  ('UNBILLED_GALV_GAIN_PCT', 'Unbilled dispatch – galvanised return may weigh more by', 10, NULL, '%', false, 'Zinc pick-up: a galvanised return may weigh up to this % more than the black sent (plus the weight tolerance)'),
  ('UNBILLED_DUP_DAYS', 'Unbilled dispatch – same lot in two records within', 3, NULL, 'days', false, 'Same party + challan / vehicle / weight within these days in App, Gate sheet and Tally = one OUT (App first)')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('unbilled-dispatch', 'Unbilled dispatch check (daily 08:00)', 'SCHEDULED', '0 8 * * *', TRUE,
   'Every material OUT (app dispatch / challans, gate sheet OUT, Tally delivery notes / job-work OUT) against a Tally sales invoice (UNBILLED_INVOICE_DAYS) or a return (UNBILLED_RETURN_DAYS): one fit = linked and recorded, the rest on /dispatch/unbilled.',
   'App only', 234)
ON CONFLICT (job_key) DO NOTHING;
