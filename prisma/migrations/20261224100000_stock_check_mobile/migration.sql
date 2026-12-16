-- Rule 255 (Puja 16-12-2026): ready, unassigned stock is assigned by the rule; a check WhatsApp goes to this mobile.
INSERT INTO satya_settings (key, value, label, pending_input, note) VALUES
  ('STOCK_CHECK_MOBILE', '', 'Stock assigned by the rule: check WhatsApp goes to (mobile)', true, 'Puja 16-12-2026: "ready unassigned stock auto assign, just the check WhatsApp". Empty = Puja''s notice mobile.')
ON CONFLICT (key) DO NOTHING;
