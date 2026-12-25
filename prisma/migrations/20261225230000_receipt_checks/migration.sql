-- Puja 25-12-2026 material receipt rule (src/modules/rm/server/receiptChecks.ts) – daily follow-ups of the receipt checks.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('receipt-checks', 'Material receipt checks (daily 10:10)', 'SCHEDULED', '10 10 * * *', TRUE,
   'Bills not booked in Tally within RECEIPT_TALLY_NOTICE_DAYS -> one notice a day to the Accounts WhatsApp group; receipts without a kanta slip and mill TC vs our own check (NABL / lab) differences -> one message to the factory group; vendor debit-note cases after the supplier notice and VENDOR_DEBIT_WAIT_DAYS -> approval queue (via Arpan).',
   'WhatsApp groups + approval queue', 237)
ON CONFLICT (job_key) DO NOTHING;
