INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('staff-wa-review', 'Factory people WhatsApp review – 12:30 + 17:30 (Satya, Abhijit, Tanmoy, Pandeyji, Souren)', 'SCHEDULED', '30 12,17 * * *', TRUE,
   'Pulls the latest WhatsApp messages from the server (Evolution), books cutting reports of the tracked people (exec setting STAFF_WA_TRACK) against the cards, raises a query for marks on no card, and sends Puja one digest with the questions / problems to answer.', 'WhatsApp', 239)
ON CONFLICT (job_key) DO NOTHING;
