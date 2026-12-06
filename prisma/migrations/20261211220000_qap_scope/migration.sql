-- Puja 06-12-2026 ("for the time being"): no QAP for Bihar, KESCo and Assam orders – a standard MQP is annexed for
-- reference instead. Editable list; empty = QAP rules everywhere as before. Additive and idempotent.
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('QAP_NOT_REQUIRED_FOR', 'STATE:Bihar; STATE:Assam; PARTY:KESCO; PARTY:Kanpur Electricity', 'QAP not required for (STATE:<state>; PARTY:<word in client / end client / project>) – standard MQP annexed instead; empty = QAP rules everywhere', 'Inspection', FALSE)
ON CONFLICT (key) DO NOTHING;
