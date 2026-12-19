-- PO mails read inside the dashboard (Puja 19-12-2026: "read PO ... system me set karo", no n8n; Gemini spend cap hit).
-- Replaces the n8n workflow "Ceebuild – Read PO mails" (kaZEWOa5cYKIqf4k) + "Ceebuild – Gemini proxy". Additive, idempotent.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('po-mail-read', 'Read PO mails (in the app)', 'SCHEDULED', '15 * * * *', TRUE,
   'Hourly: safe PO mails become orders, PO checks, then up to 5 new customer-PO mails from the mail archive are read in the app (files from Drive, Gemini with own key, else Claude) and wait on Add Order for review.',
   'App only', 247)
ON CONFLICT (job_key) DO NOTHING;
