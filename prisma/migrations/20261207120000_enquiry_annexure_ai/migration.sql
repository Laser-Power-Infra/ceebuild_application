-- Enquiry annexure / BOQ read by AI (PDF / scans; Excel is read without AI) – user 05-12-2026. Data only: the purpose
-- joins the AI guard allow-list (else every call is flagged as an anomaly). No schema change.
UPDATE ai_guard_settings SET value = value || ',enquiry_annexure'
WHERE key = 'ai_allowed_purposes' AND value NOT LIKE '%enquiry_annexure%';
