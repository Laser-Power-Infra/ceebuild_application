-- Puja 20-12-2026: daily stage plans + hourly cutting question on WhatsApp (office Evolution instance, Puja's numbers linked).
--   stage-plans-whatsapp: 08:00 Mon–Sat, today's cutting plan (section / bar wise) + every stage's active plan to group
--     CEEBUILD ORDERS, each message "This plan is only valid for today". Auto-send ON (Puja asked to ensure it goes).
--   hourly-cut-question: every hour 09:00–19:00 Mon–Sat, question to group CEEBUILD FACTORY: bars of which length cut,
--     pieces at the other stages. Auto-send ON.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order, auto_send, whatsapp_to) VALUES
  ('stage-plans-whatsapp', 'Stage plans to CEEBUILD ORDERS (08:00 Mon–Sat)', 'SCHEDULED', '0 8 * * 1-6', TRUE,
   'Today''s cutting plan (all open cards, section / bar wise, balance per mark) and the active plan of every stage (pieces ready), to the WhatsApp group CEEBUILD ORDERS; every message says the plan is only valid for today. Print sheet: /cutting-sheet.',
   'WhatsApp group', 240, TRUE, 'group:CEEBUILD ORDERS'),
  ('hourly-cut-question', 'Hourly cutting question to CEEBUILD FACTORY (09–19 Mon–Sat)', 'SCHEDULED', '0 9-19 * * 1-6', TRUE,
   'Every hour: asks the factory group how many bars of which length were cut in the last hour, and pieces at the other stages; lists today''s cutting bars.',
   'WhatsApp group', 241, TRUE, 'group:CEEBUILD FACTORY')
ON CONFLICT (job_key) DO NOTHING;
