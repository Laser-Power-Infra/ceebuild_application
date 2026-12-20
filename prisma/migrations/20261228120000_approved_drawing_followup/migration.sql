-- Puja 20-12-2026: daily follow-up to Arpan (tagged) in CEEBUILD ORDERS for approved drawings of marks on open cutting cards.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order, auto_send, whatsapp_to) VALUES
  ('approved-drawing-followup', 'Approved drawings pending – Arpan (09:15 Mon–Sat)', 'SCHEDULED', '15 9 * * 1-6', TRUE,
   'Marks on open cutting cards without the client''s approved drawing, by order, to the WhatsApp group CEEBUILD ORDERS tagging Arpan (Planning › inspection notice mobile). Nothing missing = no message.',
   'WhatsApp group', 242, TRUE, 'group:CEEBUILD ORDERS')
ON CONFLICT (job_key) DO NOTHING;
