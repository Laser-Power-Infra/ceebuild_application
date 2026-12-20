-- Cut pieces register weekly to the factory group (Puja 20-12-2026: "every week basis ye updated list jaegi", Souren +
-- Pandeyji tagged to validate). Additive, idempotent.
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('WA_ROUTE_CUT_REGISTER', 'Souren: | Pandeyji:', 'Cut pieces register (weekly, factory group): people tagged to validate – Name:mobile | Name:mobile; a name without a mobile is found in the group by its WhatsApp name', 'WhatsApp', FALSE)
ON CONFLICT (key) DO NOTHING;

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('cut-register-weekly', 'Cut pieces register to factory group (Monday 09:30)', 'SCHEDULED', '30 9 * * 1', TRUE,
   'Every Monday: the cut pieces register (every order · mark cut – section type, size, cut length, order qty / kg, cut, balance, dispatched pcs / kg, totals and average sale per week) as an xlsx to the factory WhatsApp group (WA_GROUP_FACTORY) with Souren and Pandeyji tagged (WA_ROUTE_CUT_REGISTER) to validate; an open task "Validate cut pieces register" is reminded until closed. Within staff hours (Mon–Sat 9–7).',
   'WhatsApp group via outbox', 240)
ON CONFLICT (job_key) DO NOTHING;
