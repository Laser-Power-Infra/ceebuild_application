-- Rule 258 (Puja 16-12-2026): everything new that waits for the factory's approval goes to Satya on WhatsApp.
INSERT INTO satya_settings (key, value, label, pending_input, note) VALUES
  ('FACTORY_APPROVAL_MOBILE', '', 'Approvals waiting for the factory: WhatsApp goes to (Satya, mobile)', true, 'Puja 16-12-2026. Empty = no message, the tasks still show on My tasks.')
ON CONFLICT (key) DO NOTHING;
