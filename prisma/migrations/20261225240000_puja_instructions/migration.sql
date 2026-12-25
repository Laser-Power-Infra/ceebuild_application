-- Puja 25-12-2026: every instruction she gives is listed with done / pending / blocked; a job re-checks pending
-- ones against their evidence and sends her one WhatsApp summary a day.
CREATE TABLE IF NOT EXISTS puja_instructions (
  id            SERIAL PRIMARY KEY,
  given_on      DATE NOT NULL DEFAULT CURRENT_DATE,
  text          TEXT NOT NULL,
  area          TEXT,
  owner         TEXT,
  status        TEXT NOT NULL DEFAULT 'PENDING',   -- PENDING | IN_PROGRESS | DONE | BLOCKED
  blocked_on    TEXT,
  evidence_kind TEXT,                              -- COMMIT | ONCE_JOB | SETTING | EDIT_LOG | MANUAL
  evidence_ref  TEXT,
  done_on       TIMESTAMPTZ,
  note          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS puja_instructions_status_idx ON puja_instructions (status);

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('puja-instructions', 'Puja''s instructions – re-check pending (every 30 min) + daily summary 19:00', 'SCHEDULED', '*/30 * * * *', TRUE,
   'Pending / blocked instructions are re-checked against their evidence (once-job ran, setting set, change logged); found = Done. One WhatsApp summary to Puja a day after 19:00: done today, pending, blocked (with what is needed).',
   'WhatsApp', 237)
ON CONFLICT (job_key) DO NOTHING;

INSERT INTO puja_instructions (given_on, text, area, owner, status, blocked_on, evidence_kind, evidence_ref, done_on)
SELECT * FROM (VALUES
  (DATE '2026-12-25', 'Fabrication category Distribution / Substation-TX; Rs 10/kg extra for substation / transmission (Costing Master)', 'Costing', 'Claude', 'DONE', NULL, 'COMMIT', '79cfb3a3', now()),
  (DATE '2026-12-25', 'Approvals one by one via Arpan, recorded in Puja''s name; offer validity max 7 days; BOM change after offer; regular items monthly rate + master auto-update', 'Offer / approvals', 'Claude', 'DONE', NULL, 'COMMIT', '46c6bf18', now()),
  (DATE '2026-12-25', 'Indent only after drawing approval; full-set drawing mail; reminders for all parties; offcut at scrap rate; cutting follows merged plan; indent enquiry with sizes + drawing no.', 'Indent', 'Claude', 'DONE', NULL, 'COMMIT', 'ff7723d6', now()),
  (DATE '2026-12-25', 'Rule book: duplicates merged, settled conflicts merged, BOM double validation, production card released on creation', 'Rule book', 'Claude', 'DONE', NULL, 'COMMIT', '2f4a380e', now()),
  (DATE '2026-12-25', 'Finish not stated = assumed HDG with note; bolts as separate add-on line; offer stock shown "Assigned to enquiry"', 'Offer', 'Claude', 'DONE', NULL, 'COMMIT', '772236a4', now()),
  (DATE '2026-12-25', 'Enquiry mails no limit; generic item = docket + BOM request; priority direct tender > purchase > tender > rest', 'Enquiry', 'Claude', 'DONE', NULL, 'COMMIT', 'f56df8cb', now()),
  (DATE '2026-12-25', 'BOM request / drawing reminders as reply on the party''s own thread; all attachments read', 'Enquiry', 'Claude', 'DONE', NULL, 'COMMIT', '3577edbe', now()),
  (DATE '2026-12-25', 'Courier freight below 1 MT', 'Costing', 'Claude', 'DONE', NULL, 'COMMIT', '55eb8103', now()),
  (DATE '2026-12-25', 'Material receipt checks: TC vs IS, kanta / bill / Tally, Accounts group notice in 2 days, supplier notice before debit note', 'Receipt', 'Claude', 'DONE', NULL, 'COMMIT', '8181e314', now()),
  (DATE '2026-12-25', 'Offer follow-up (buyer WhatsApp, 11:00 / 16:00 mails, Arpan list, 7-day keep open / close) + order acknowledgement mail', 'Offer', 'Claude', 'DONE', NULL, 'COMMIT', '1fc476c5', now()),
  (DATE '2026-12-25', 'Purchase PO made in the app, sent from Laser mail, same no. in Tally, supplier follow-up + score', 'Purchase', 'Claude', 'DONE', NULL, 'COMMIT', '776b05a4', now()),
  (DATE '2026-12-25', 'Approvals no longer straight to Puja; PO review checks GST / qty variation / delivery state', 'Approvals', 'Claude', 'DONE', NULL, 'COMMIT', '63b8f4ed', now()),
  (DATE '2026-12-25', 'Missing rules written in the rule book (21 rules, validation list, "goes to Puja" = via Arpan)', 'Rule book', 'Claude', 'DONE', NULL, 'COMMIT', 'c3014c32', now()),
  (DATE '2026-12-25', 'WhatsApp Avirup: set up Amazon Business account for Ceebuild; Arpan / Pandeyji to follow up', 'Purchase', 'Claude', 'PENDING', NULL, 'ONCE_JOB', 'once_20261225_avirup_amazon_setup', NULL),
  (DATE '2026-12-25', 'WhatsApp factory group + Tanmay: dry run of the annealing machine', 'Factory', 'Claude', 'PENDING', NULL, 'ONCE_JOB', 'once_20261225_annealing_dry_run', NULL),
  (DATE '2026-12-25', 'Supplier PO emails in vendor master (from records) + PO auto-send on', 'Purchase', 'Claude', 'PENDING', NULL, 'SETTING', 'PURCHASE_PO_AUTOSEND', NULL),
  (DATE '2026-12-25', 'Cutting rules, multiple operators from attendance, inspection inside the entry, stage order (marking before bending, annealing) + time limits with escalation', 'Factory', 'Claude', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Galvanising return mark-wise; scrap voice note to Rakhi ma''am at 1 MT (her decision only)', 'Galvanising / scrap', 'Claude', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Inspector''s report read by OCR; NABL needed = hold final report + DI request; DI follow-up via Arpan; dispatch planned next day after DI', 'Inspection / dispatch', 'Claude', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Dispatch plan vehicle-wise from DI; per-vehicle challan, packing list, guarantee certificate pre-made, only vehicle / driver / kanta / LR / e-way bill to fill', 'Dispatch', 'Claude', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Receipt gaps: non-steel certificates, QC readings vs TC, auto NCR, supplier notice in-thread, inward mapping display', 'Receipt', 'Claude', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Offer follow-up gaps: party reply on the offer thread, offer thread id from n8n', 'Offer', 'Claude', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Courier rate in Costing Master (costings below 1 MT blocked until set)', 'Costing', 'Puja / Purchase', 'BLOCKED', 'Courier Rs/kg (and minimum charge) – from past courier bills or Puja', 'SETTING', 'FREIGHT_COURIER', NULL),
  (DATE '2026-12-25', 'WB #166 / #167: standard weights for CB-0396 / CB-0400, #167 sheet quantity column, then stock check + indent', 'Orders', 'Claude', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Regular items: real item names + suppliers for the monthly rate enquiry', 'Costing', 'Claude', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Our part drawings attached as files in drawing mails', 'Drawings', 'Claude', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Offer validity: 7 days for all, or 4 working days for PGVCL?', 'Offer', 'Puja', 'BLOCKED', 'Puja''s decision', 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Rule discussion: QC, dispatch, billing / accounts stages', 'Rule book', 'Puja + Claude', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Galvanising send / return follow-up is Pandeyji''s responsibility (galvaniser committed return date, reminders to him)', 'Galvanising', 'Pandeyji', 'PENDING', NULL, 'MANUAL', NULL, NULL),
  (DATE '2026-12-25', 'Instruction list in the app with auto re-check + daily summary', 'App', 'Claude', 'DONE', NULL, 'MANUAL', NULL, now())
) AS v(given_on, text, area, owner, status, blocked_on, evidence_kind, evidence_ref, done_on)
WHERE NOT EXISTS (SELECT 1 FROM puja_instructions);
