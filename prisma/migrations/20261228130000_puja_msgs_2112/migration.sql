-- Puja 21-12-2026: one-time WhatsApp messages (Minmoy Tally, Pandeyji lab instruments, Abhijit galvaniser TC, Avirup zinc TC)
-- sent by the app at 09:30 IST on 21-12-2026 through the outbox (the job does nothing on any other day).
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order, auto_send, whatsapp_to) VALUES
  ('puja-msgs-2112', 'One-time messages 21-12 (Minmoy, Pandeyji, Abhijit, Avirup)', 'SCHEDULED', '30 9 21 12 *', TRUE,
   'Puja 21-12-2026: Tally load + GI pipe bill (Minmoy), lab instruments (Pandeyji), galvaniser TC (Abhijit), zinc ingot TC (Avirup) – through the WhatsApp outbox; runs only on 21-12-2026.',
   'WhatsApp outbox', 243, TRUE, NULL)
ON CONFLICT (job_key) DO NOTHING;
