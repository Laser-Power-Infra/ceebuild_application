-- GST / TDS checks: statement PDFs (GSTR-2B, 26AS, GST-TDS, GSTR-1, TDS return) are read once by the AI
-- (cached per file hash in acc_ai_cache); the purpose joins the AI guard allow-list. No schema change.
UPDATE ai_guard_settings SET value = value || ',stat_pdf_read'
WHERE key = 'ai_allowed_purposes' AND value NOT LIKE '%stat_pdf_read%';
