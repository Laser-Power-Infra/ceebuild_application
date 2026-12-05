-- Approved drawings / GTP shared on order mail threads (attachments or Google Drive links) stored on the order daily
-- (user 05-12-2026, PO LIL/SBPDCL/RDSS/.../112 letter 2333 missed). Insert only.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('drawings-from-mail', 'Approved drawings / GTP from order mails', 'SCHEDULED', '30 7 * * *', TRUE,
   'Reads every mapped mail thread of open orders: drawing / GTP attachments and Google Drive links next to drawing / GTP / approval words are stored once on the order (order documents -> approved drawing / GTP files).',
   'App only', 160)
ON CONFLICT (job_key) DO NOTHING;
