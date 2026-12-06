-- Accounts daily mailer (Puja 06-12-2026): one combined mail a day with every accounts item (material received not
-- booked in Tally, app entries not in Tally, billing differences, collections, LC / BG, cash alert). n8n sends it;
-- until ACCOUNTS_DAILY_AUTO_SEND = 1 it is only reported as "would send".
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('ACCOUNTS_DAILY_MAIL_TO', 'Accounts daily mail – to (comma separated)', NULL, NULL, NULL, true, 'Who gets the one combined accounts mail each day.'),
  ('ACCOUNTS_DAILY_MAIL_CC', 'Accounts daily mail – cc (comma separated)', NULL, NULL, NULL, false, 'Copy of the daily accounts mail (e.g. Puja).'),
  ('ACCOUNTS_DAILY_AUTO_SEND', 'Accounts daily mail – send automatically (1 = on)', 0, NULL, NULL, false, 'Off = n8n only logs "would send".')
ON CONFLICT ("key") DO NOTHING;
