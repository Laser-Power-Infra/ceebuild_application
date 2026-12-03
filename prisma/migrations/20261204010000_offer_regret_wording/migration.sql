-- ===== OFFER RISK (03-12-2026 r4) =====
-- Offer "subject to approval" clause + regret letter wording (src/lib/offer/wording.ts). Data only, no
-- schema change: rows in admin_settings (editable on Admin > Settings, every change in edit_logs).
-- Placeholders: {utility} {party} {enquiryRef} {reason} {date}.
INSERT INTO admin_settings (key, value, label, pending) VALUES
  ('OFFER_STA_LINE_TEXT', 'Subject to approval of drawing / QAP by {utility}', 'Offer PDF: clause printed under a line that is subject to approval (mandatory utility, no pre-approved drawing)', false),
  ('OFFER_STA_TERM_LABEL', 'Subject to approval :', 'Offer PDF: label of the extra term when any line is subject to approval', false),
  ('OFFER_STA_TERM_TEXT', 'Items marked "Subject to approval" are offered subject to approval of our drawing / QAP by {utility}. Price and delivery period will be confirmed on receipt of the approval; delivery will be counted from the date of approval.', 'Offer PDF: text of the subject-to-approval term', false),
  ('OFFER_REGRET_LINE_TEXT', 'Regret - not quoted', 'Offer PDF: text under a line marked Regret (rate printed as REGRET, no value)', false),
  ('REGRET_LETTER_SUBJECT', 'Regret against your enquiry {enquiryRef}', 'Regret letter: subject', false),
  ('REGRET_LETTER_BODY1', 'We thank you for your enquiry {enquiryRef} and for considering us for your requirement.', 'Regret letter: paragraph 1', false),
  ('REGRET_LETTER_BODY2', 'After careful review, we regret that we are unable to submit our offer against this enquiry. Reason: {reason}.', 'Regret letter: paragraph 2 ({reason} = the reason recorded with Regret)', false),
  ('REGRET_LETTER_BODY3', 'We value our association with you and look forward to the opportunity of serving you against your future requirements.', 'Regret letter: paragraph 3', false)
ON CONFLICT (key) DO NOTHING;
