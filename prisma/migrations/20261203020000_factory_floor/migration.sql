-- Factory floor (spec 7B, Puja 01-12-2026): hourly machine entry + n8n hourly check, machine capacity by
-- section band (Satya proposes, Puja approves), random dimension checks (IS 2500 Pt 1 level II), Lab &
-- Instruments (extends the F-09 register qa_instruments), lab basics checklist, maintenance (PM templates,
-- daily job card, breakdown tickets on machine_breakdowns), tool life, lot test manual (EN / BN / HI).
-- Additive only.

-- ---------------------------------------------------------------- settings (single row id = 1)
CREATE TABLE IF NOT EXISTS factory_settings (
  id INT PRIMARY KEY DEFAULT 1,
  shift_start_hour INT NOT NULL DEFAULT 8,
  shift_end_hour INT NOT NULL DEFAULT 20,
  skip_hours INT[] NOT NULL DEFAULT '{}',
  off_weekdays INT[] NOT NULL DEFAULT '{0}',
  hourly_grace_minutes INT NOT NULL DEFAULT 15,
  hourly_entry_user TEXT NULL,
  hourly_auto_send BOOLEAN NOT NULL DEFAULT FALSE,
  hourly_recipients TEXT[] NOT NULL DEFAULT '{}',
  escalate_after_slots INT NOT NULL DEFAULT 2,
  escalation_recipients TEXT[] NOT NULL DEFAULT '{}',
  calibration_lead_days INT NOT NULL DEFAULT 15,
  calibration_recipients TEXT[] NOT NULL DEFAULT '{}',
  maintenance_person TEXT NULL,
  tool_alert_pct DECIMAL(5,2) NOT NULL DEFAULT 90,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO factory_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------- idle reasons (editable master)
CREATE TABLE IF NOT EXISTS idle_reasons (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE
);
INSERT INTO idle_reasons (code, label, sort_order) VALUES
  ('NO_PLAN', 'No plan / card for the machine', 1),
  ('NO_MATERIAL', 'Material not available', 2),
  ('NO_OPERATOR', 'Operator absent', 3),
  ('BREAKDOWN', 'Machine breakdown', 4),
  ('POWER_CUT', 'Power cut', 5),
  ('TOOL_CHANGE', 'Tool / die change', 6),
  ('SETUP', 'Set-up / first piece', 7),
  ('MAINTENANCE', 'Planned maintenance', 8),
  ('WAITING_QC', 'Waiting for QC / drawing', 9),
  ('OTHER', 'Other (write the reason)', 10)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------- hourly entries (Kalyan, machine-wise)
CREATE TABLE IF NOT EXISTS machine_hourly_entries (
  id SERIAL PRIMARY KEY,
  machine_id INT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  entry_date DATE NOT NULL,
  hour_slot INT NOT NULL,
  status TEXT NOT NULL,
  idle_reason TEXT NULL,
  reason_text TEXT NULL,
  section TEXT NULL,
  pieces INT NULL,
  kg DECIMAL(14,3) NULL,
  operator_name TEXT NULL,
  card_ref TEXT NULL,
  breakdown_id INT NULL,
  entered_by_id INT NULL,
  entered_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS machine_hourly_entries_slot_key ON machine_hourly_entries(machine_id, entry_date, hour_slot);
CREATE INDEX IF NOT EXISTS machine_hourly_entries_date_idx ON machine_hourly_entries(entry_date);

CREATE TABLE IF NOT EXISTS hourly_alert_log (
  id SERIAL PRIMARY KEY,
  entry_date DATE NOT NULL,
  hour_slot INT NOT NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  recipients TEXT[] NOT NULL DEFAULT '{}',
  sent BOOLEAN NOT NULL DEFAULT FALSE,
  result JSONB NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS hourly_alert_log_slot_key ON hourly_alert_log(entry_date, hour_slot, level);

-- ---------------------------------------------------------------- machine capacity by section band
CREATE TABLE IF NOT EXISTS machine_capacity_bands (
  id SERIAL PRIMARY KEY,
  machine_id INT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  section_family TEXT NOT NULL,
  size_from_mm DECIMAL(10,2) NULL,
  size_to_mm DECIMAL(10,2) NULL,
  thickness_max_mm DECIMAL(8,2) NULL,
  capacity_qty DECIMAL(14,3) NOT NULL,
  capacity_unit TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PROPOSED',
  replaces_id INT NULL,
  approval_request_id INT NULL,
  remarks TEXT NULL,
  proposed_by_name TEXT NULL,
  proposed_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_by_name TEXT NULL,
  approved_at TIMESTAMPTZ(6) NULL,
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS machine_capacity_bands_machine_idx ON machine_capacity_bands(machine_id, status);

-- ---------------------------------------------------------------- IS 2500 Pt 1, general inspection level II
CREATE TABLE IF NOT EXISTS sampling_plan_rows (
  id SERIAL PRIMARY KEY,
  standard TEXT NOT NULL DEFAULT 'IS2500-1',
  level TEXT NOT NULL DEFAULT 'II',
  lot_from INT NOT NULL,
  lot_to INT NULL,
  code_letter TEXT NOT NULL,
  sample_size INT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS sampling_plan_rows_key ON sampling_plan_rows(standard, level, lot_from);
INSERT INTO sampling_plan_rows (standard, level, lot_from, lot_to, code_letter, sample_size) VALUES
  ('IS2500-1', 'II', 2, 8, 'A', 2),
  ('IS2500-1', 'II', 9, 15, 'B', 3),
  ('IS2500-1', 'II', 16, 25, 'C', 5),
  ('IS2500-1', 'II', 26, 50, 'D', 8),
  ('IS2500-1', 'II', 51, 90, 'E', 13),
  ('IS2500-1', 'II', 91, 150, 'F', 20),
  ('IS2500-1', 'II', 151, 280, 'G', 32),
  ('IS2500-1', 'II', 281, 500, 'H', 50),
  ('IS2500-1', 'II', 501, 1200, 'J', 80),
  ('IS2500-1', 'II', 1201, 3200, 'K', 125),
  ('IS2500-1', 'II', 3201, 10000, 'L', 200),
  ('IS2500-1', 'II', 10001, 35000, 'M', 315),
  ('IS2500-1', 'II', 35001, 150000, 'N', 500),
  ('IS2500-1', 'II', 150001, 500000, 'P', 800),
  ('IS2500-1', 'II', 500001, NULL, 'Q', 1250)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- random dimension checks
CREATE TABLE IF NOT EXISTS dimension_checks (
  id SERIAL PRIMARY KEY,
  check_date DATE NOT NULL,
  order_id INT NULL REFERENCES orders(id) ON DELETE SET NULL,
  machine_id INT NULL REFERENCES machines(id) ON DELETE SET NULL,
  stage TEXT NOT NULL,
  mark_no TEXT NULL,
  part_code TEXT NULL,
  section TEXT NULL,
  pcs_processed INT NOT NULL,
  sample_size INT NOT NULL,
  sample_basis TEXT NOT NULL,
  code_letter TEXT NULL,
  qap_sample_qty INT NULL,
  qap_per_pcs INT NULL,
  instrument_no TEXT NULL,
  result TEXT NULL,
  remarks TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS dimension_checks_date_idx ON dimension_checks(check_date);
CREATE INDEX IF NOT EXISTS dimension_checks_order_idx ON dimension_checks(order_id);

CREATE TABLE IF NOT EXISTS dimension_check_samples (
  id SERIAL PRIMARY KEY,
  check_id INT NOT NULL REFERENCES dimension_checks(id) ON DELETE CASCADE,
  sample_no INT NOT NULL,
  dot_marked BOOLEAN NOT NULL DEFAULT FALSE,
  readings JSONB NOT NULL DEFAULT '[]'::jsonb,
  ok BOOLEAN NULL,
  remarks TEXT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS dimension_check_samples_key ON dimension_check_samples(check_id, sample_no);

-- ---------------------------------------------------------------- Lab & Instruments (extends F-09 qa_instruments)
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS ceebuild_sl_no TEXT NULL;
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS make TEXT NULL;
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS maker_serial TEXT NULL;
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS instrument_type TEXT NULL;
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS specs JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS cert_values JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS cert_check TEXT NULL;
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS cert_check_notes TEXT NULL;
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS lead_days INT NULL;
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'APPROVED';
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS approval_request_id INT NULL;
ALTER TABLE qa_instruments ADD COLUMN IF NOT EXISTS due_alert_sent_for DATE NULL;

CREATE TABLE IF NOT EXISTS instrument_types (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  -- [{ key, label, unit, rule }] rule: MIN (cert >= required) | MAX (cert <= required) | EQ
  spec_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  interval_months INT NOT NULL DEFAULT 12,
  active BOOLEAN NOT NULL DEFAULT TRUE
);
INSERT INTO instrument_types (code, label, spec_fields, interval_months) VALUES
  ('VERNIER', 'Vernier caliper', '[{"key":"rangeMm","label":"Range","unit":"mm","rule":"MIN"},{"key":"leastCountMm","label":"Least count","unit":"mm","rule":"MAX"},{"key":"maxErrorMm","label":"Max permissible error","unit":"mm","rule":"MAX"}]', 12),
  ('MICROMETER', 'Micrometer', '[{"key":"rangeMm","label":"Range","unit":"mm","rule":"MIN"},{"key":"leastCountMm","label":"Least count","unit":"mm","rule":"MAX"},{"key":"maxErrorMm","label":"Max permissible error","unit":"mm","rule":"MAX"}]', 12),
  ('TAPE', 'Measuring tape', '[{"key":"rangeM","label":"Length","unit":"m","rule":"MIN"},{"key":"leastCountMm","label":"Least count","unit":"mm","rule":"MAX"},{"key":"accuracyClass","label":"Accuracy class","unit":"","rule":"EQ"}]', 12),
  ('STEEL_RULE', 'Steel rule', '[{"key":"rangeMm","label":"Length","unit":"mm","rule":"MIN"},{"key":"leastCountMm","label":"Least count","unit":"mm","rule":"MAX"}]', 12),
  ('DFT_GAUGE', 'Coating thickness (DFT) gauge', '[{"key":"rangeMicron","label":"Range","unit":"µm","rule":"MIN"},{"key":"resolutionMicron","label":"Resolution","unit":"µm","rule":"MAX"},{"key":"accuracyPct","label":"Accuracy","unit":"%","rule":"MAX"}]', 12),
  ('WELD_GAUGE', 'Weld / fillet gauge', '[{"key":"rangeMm","label":"Range","unit":"mm","rule":"MIN"},{"key":"leastCountMm","label":"Least count","unit":"mm","rule":"MAX"}]', 12),
  ('TRY_SQUARE', 'Try square', '[{"key":"sizeMm","label":"Size","unit":"mm","rule":"MIN"},{"key":"squarenessMm","label":"Squareness error","unit":"mm","rule":"MAX"}]', 12),
  ('WEIGH_SCALE', 'Weighing scale', '[{"key":"capacityKg","label":"Capacity","unit":"kg","rule":"MIN"},{"key":"readabilityKg","label":"Readability","unit":"kg","rule":"MAX"}]', 12),
  ('RADIUS_GAUGE', 'Radius / thread gauge', '[{"key":"rangeMm","label":"Range","unit":"mm","rule":"MIN"}]', 12),
  ('OTHER', 'Other instrument', '[]', 12)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------- lab basics checklist (31 items, editable)
CREATE TABLE IF NOT EXISTS lab_checklist_items (
  id SERIAL PRIMARY KEY,
  sl_no INT NOT NULL,
  category TEXT NULL,
  item TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'TO_CHECK',
  checked_on DATE NULL,
  remarks TEXT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS lab_checklist_items_sl_key ON lab_checklist_items(sl_no);
INSERT INTO lab_checklist_items (sl_no, category, item) VALUES
  (1, 'Room', 'Separate lab / QC room with lockable door'),
  (2, 'Room', 'Clean work table with surface plate area'),
  (3, 'Room', 'Adequate lighting (min. 500 lux on the table)'),
  (4, 'Room', 'Instrument storage cupboard (dust-free)'),
  (5, 'Room', 'Room temperature noted daily (thermometer on wall)'),
  (6, 'Room', 'Power point with stabiliser for electronic gauges'),
  (7, 'Instruments', 'Vernier calipers 0-150 / 0-300 mm (calibrated)'),
  (8, 'Instruments', 'Measuring tapes 5 m / 30 m (calibrated)'),
  (9, 'Instruments', 'Steel rules 300 / 1000 mm (calibrated)'),
  (10, 'Instruments', 'Coating thickness (DFT) gauge with calibration foils'),
  (11, 'Instruments', 'Weld fillet gauge set'),
  (12, 'Instruments', 'Try square and protractor'),
  (13, 'Instruments', 'Micrometer 0-25 mm'),
  (14, 'Instruments', 'Radius gauge set'),
  (15, 'Instruments', 'Weighing scale (platform) with stamping certificate'),
  (16, 'Instruments', 'Hole / pin gauges for bolt holes'),
  (17, 'Instruments', 'Magnifying glass for surface defects'),
  (18, 'Records', 'F-09 calibration register up to date'),
  (19, 'Records', 'Calibration certificates filed (NABL lab)'),
  (20, 'Records', 'Calibrated instrument list displayed in the lab'),
  (21, 'Records', 'QAP / ITP copies of running orders'),
  (22, 'Records', 'Relevant IS codes available (IS 2062, IS 4759, IS 2629, IS 2633, IS 2500, IS 808)'),
  (23, 'Records', 'Approved drawings of running orders (latest revision)'),
  (24, 'Records', 'Mill test certificates (TC) file by heat no.'),
  (25, 'Records', 'Stage inspection / dimension check records'),
  (26, 'Records', 'NCR register (F-10)'),
  (27, 'Practice', 'Instruments identified with Ceebuild Sl. No. and due-date sticker'),
  (28, 'Practice', 'Out-of-calibration instruments segregated and tagged'),
  (29, 'Practice', 'Sample pieces marked with one marker dot'),
  (30, 'Practice', 'Lot test manual displayed (English / Bengali / Hindi)'),
  (31, 'Safety', 'First-aid box, fire extinguisher and PPE in the lab')
ON CONFLICT (sl_no) DO NOTHING;

-- ---------------------------------------------------------------- maintenance
CREATE TABLE IF NOT EXISTS pm_templates (
  id SERIAL PRIMARY KEY,
  machine_type TEXT NOT NULL,
  task TEXT NOT NULL,
  frequency_days INT NOT NULL DEFAULT 1,
  std_minutes INT NOT NULL DEFAULT 10,
  sort_order INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS pm_templates_type_idx ON pm_templates(machine_type);
INSERT INTO pm_templates (machine_type, task, frequency_days, std_minutes, sort_order)
SELECT v.machine_type, v.task, v.frequency_days, v.std_minutes, v.sort_order
FROM (VALUES
  ('ALL', 'Clean machine, remove scale and offcuts', 1, 10, 1),
  ('ALL', 'Check oil level and lubricate slides', 1, 10, 2),
  ('ALL', 'Check guards, emergency stop and earthing', 7, 15, 3),
  ('ALL', 'Check electrical panel, cables and motor temperature', 30, 30, 4),
  ('SHEARING', 'Check blade clearance and blade edge', 7, 20, 10),
  ('CROPPING', 'Check cropping blade edge and bolts', 7, 20, 11),
  ('PUNCHING', 'Check punch / die wear and alignment', 1, 10, 12),
  ('BENDING', 'Check hydraulic oil leaks and pressure', 7, 15, 13),
  ('WELDING', 'Check welding cables, holder and earth clamp', 1, 5, 14)
) AS v(machine_type, task, frequency_days, std_minutes, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM pm_templates);

CREATE TABLE IF NOT EXISTS maintenance_job_cards (
  id SERIAL PRIMARY KEY,
  card_date DATE NOT NULL,
  assignee TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  remarks TEXT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS maintenance_job_cards_date_key ON maintenance_job_cards(card_date);

CREATE TABLE IF NOT EXISTS maintenance_job_lines (
  id SERIAL PRIMARY KEY,
  card_id INT NOT NULL REFERENCES maintenance_job_cards(id) ON DELETE CASCADE,
  machine_id INT NULL REFERENCES machines(id) ON DELETE SET NULL,
  template_id INT NULL REFERENCES pm_templates(id) ON DELETE SET NULL,
  breakdown_id INT NULL REFERENCES machine_breakdowns(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'PM',
  task TEXT NOT NULL,
  std_minutes INT NULL,
  started_at TIMESTAMPTZ(6) NULL,
  finished_at TIMESTAMPTZ(6) NULL,
  actual_minutes INT NULL,
  done BOOLEAN NOT NULL DEFAULT FALSE,
  remarks TEXT NULL
);
CREATE INDEX IF NOT EXISTS maintenance_job_lines_card_idx ON maintenance_job_lines(card_id);
CREATE INDEX IF NOT EXISTS maintenance_job_lines_machine_idx ON maintenance_job_lines(machine_id, template_id);

-- Breakdown tickets = the existing breakdown log, extended.
ALTER TABLE machine_breakdowns ADD COLUMN IF NOT EXISTS ticket_no TEXT NULL;
ALTER TABLE machine_breakdowns ADD COLUMN IF NOT EXISTS status TEXT NULL;
ALTER TABLE machine_breakdowns ADD COLUMN IF NOT EXISTS priority TEXT NULL;
ALTER TABLE machine_breakdowns ADD COLUMN IF NOT EXISTS assigned_to TEXT NULL;
ALTER TABLE machine_breakdowns ADD COLUMN IF NOT EXISTS root_cause TEXT NULL;
ALTER TABLE machine_breakdowns ADD COLUMN IF NOT EXISTS spares_used TEXT NULL;
ALTER TABLE machine_breakdowns ADD COLUMN IF NOT EXISTS source TEXT NULL;
ALTER TABLE machine_breakdowns ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ(6) NULL;

-- ---------------------------------------------------------------- tool life (usage from hourly entries)
CREATE TABLE IF NOT EXISTS machine_tools (
  id SERIAL PRIMARY KEY,
  machine_id INT NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  tool_name TEXT NOT NULL,
  life_qty DECIMAL(14,2) NOT NULL,
  -- PCS (pieces entered in hourly entries) | HOURS (running hourly slots)
  life_unit TEXT NOT NULL DEFAULT 'PCS',
  fitted_on DATE NOT NULL,
  removed_on DATE NULL,
  status TEXT NOT NULL DEFAULT 'IN_USE',
  remarks TEXT NULL,
  updated_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS machine_tools_machine_idx ON machine_tools(machine_id, status);

-- ---------------------------------------------------------------- lot test manual (EN / BN / HI)
CREATE TABLE IF NOT EXISTS lot_test_manual (
  id SERIAL PRIMARY KEY,
  sl_no INT NOT NULL,
  topic TEXT NOT NULL,
  text_en TEXT NOT NULL,
  text_bn TEXT NULL,
  text_hi TEXT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS lot_test_manual_sl_key ON lot_test_manual(sl_no);
INSERT INTO lot_test_manual (sl_no, topic, text_en, text_bn, text_hi) VALUES
  (1, 'Before you start',
   'Check that the instrument has a Ceebuild Sl. No. sticker and its calibration due date has not passed. Do not use an instrument that is out of calibration.',
   'যন্ত্রে Ceebuild ক্রমিক নম্বরের স্টিকার আছে কিনা এবং ক্যালিব্রেশনের তারিখ পেরিয়ে যায়নি কিনা দেখুন। ক্যালিব্রেশনের মেয়াদ শেষ হওয়া যন্ত্র ব্যবহার করবেন না।',
   'जांचें कि उपकरण पर Ceebuild क्रम संख्या का स्टिकर है और कैलिब्रेशन की तारीख निकली नहीं है। कैलिब्रेशन से बाहर उपकरण का उपयोग न करें।'),
  (2, 'Sample size',
   'The app tells you how many pieces to check (IS 2500 Part 1, level II, from the pieces processed). If the QAP gives a quantity, the QAP quantity is used.',
   'কতগুলি পিস পরীক্ষা করতে হবে অ্যাপ বলে দেবে (IS 2500 পার্ট ১, লেভেল II, তৈরি পিসের সংখ্যা থেকে)। QAP-তে সংখ্যা দেওয়া থাকলে সেটিই নেওয়া হবে।',
   'ऐप बताएगा कितने पीस जांचने हैं (IS 2500 भाग 1, लेवल II, बने हुए पीस से)। QAP में संख्या दी हो तो वही संख्या मानी जाएगी।'),
  (3, 'Pick and mark samples',
   'Pick the sample pieces at random from the whole lot, not only from the top. Put ONE marker dot on each sampled piece. Write the sample number only in the record, never on the piece.',
   'পুরো লট থেকে এলোমেলোভাবে নমুনা পিস নিন, শুধু উপরের থেকে নয়। প্রতিটি নমুনা পিসে একটি মার্কার ডট দিন। নমুনা নম্বর শুধু রেকর্ডে লিখুন, পিসে নয়।',
   'पूरे लॉट से बिना चुने (रैंडम) नमूना पीस लें, सिर्फ ऊपर से नहीं। हर नमूना पीस पर एक मार्कर डॉट लगाएं। नमूना नंबर सिर्फ रिकॉर्ड में लिखें, पीस पर नहीं।'),
  (4, 'Dimension check',
   'Measure length, hole diameter, hole pitch, edge distance and bend angle as per the part drawing. No negative tolerance is accepted on any size.',
   'পার্ট ড্রয়িং অনুযায়ী দৈর্ঘ্য, ছিদ্রের ব্যাস, ছিদ্রের দূরত্ব (পিচ), কিনারা থেকে দূরত্ব এবং বাঁকের কোণ মাপুন। কোনো মাপে কম (নেগেটিভ) টলারেন্স গ্রহণযোগ্য নয়।',
   'पार्ट ड्रॉइंग के अनुसार लंबाई, छेद का व्यास, छेद की दूरी (पिच), किनारे से दूरी और मोड़ का कोण मापें। किसी भी माप में कम (नेगेटिव) टॉलरेंस स्वीकार नहीं है।'),
  (5, 'Visual check',
   'Look for burrs, cracks, sharp edges, lamination and wrong mark stamping. Every piece must carry its mark number.',
   'বার, ফাটল, ধারালো কিনারা, ল্যামিনেশন এবং ভুল মার্ক স্ট্যাম্পিং দেখুন। প্রতিটি পিসে তার মার্ক নম্বর থাকতে হবে।',
   'बर, दरार, नुकीले किनारे, लेमिनेशन और गलत मार्क स्टैम्पिंग देखें। हर पीस पर उसका मार्क नंबर होना चाहिए।'),
  (6, 'Galvanising – coating thickness',
   'After galvanising, measure the coating thickness with the DFT gauge at five places on each sample piece. Check the gauge on its foil first. Record every reading.',
   'গ্যালভানাইজিংয়ের পরে DFT গেজ দিয়ে প্রতিটি নমুনা পিসের পাঁচ জায়গায় কোটিংয়ের পুরুত্ব মাপুন। আগে ফয়েলে গেজ যাচাই করুন। প্রতিটি রিডিং লিখে রাখুন।',
   'गैल्वनाइजिंग के बाद DFT गेज से हर नमूना पीस पर पांच जगह कोटिंग की मोटाई मापें। पहले फॉयल पर गेज जांचें। हर रीडिंग लिखें।'),
  (7, 'Galvanising – adhesion and visual',
   'Check adhesion with the knife test and look for bare spots, flux, ash and lumps. NABL stripping / Preece test is needed only when the order asks for it.',
   'ছুরি পরীক্ষা দিয়ে আঠালোতা (অ্যাডহেশন) দেখুন এবং খালি জায়গা, ফ্লাক্স, ছাই ও দলা দেখুন। NABL স্ট্রিপিং / প্রিস টেস্ট কেবল অর্ডারে চাইলে লাগবে।',
   'चाकू परीक्षण से चिपकाव (एडहेशन) जांचें और खाली जगह, फ्लक्स, राख और गांठ देखें। NABL स्ट्रिपिंग / प्रीस टेस्ट तभी चाहिए जब ऑर्डर में मांगा गया हो।'),
  (8, 'Out of limit',
   'If any reading is out of limit, stop, keep the lot aside and tell the QC in-charge. The app raises an NCR automatically when the reading is saved.',
   'কোনো রিডিং সীমার বাইরে হলে কাজ থামান, লটটি আলাদা রাখুন এবং QC ইনচার্জকে জানান। রিডিং সেভ করলে অ্যাপ নিজে থেকেই NCR তৈরি করবে।',
   'कोई भी रीडिंग सीमा से बाहर हो तो रुकें, लॉट को अलग रखें और QC इंचार्ज को बताएं। रीडिंग सेव करने पर ऐप अपने आप NCR बनाएगा।'),
  (9, 'Record',
   'Enter the readings in the app the same day, with the instrument number. The test report prints the list of calibrated instruments used.',
   'একই দিনে যন্ত্রের নম্বর সহ রিডিং অ্যাপে লিখুন। টেস্ট রিপোর্টে ব্যবহৃত ক্যালিব্রেটেড যন্ত্রের তালিকা ছাপা হবে।',
   'उसी दिन उपकरण नंबर के साथ रीडिंग ऐप में दर्ज करें। टेस्ट रिपोर्ट में इस्तेमाल किए गए कैलिब्रेटेड उपकरणों की सूची छपेगी।')
ON CONFLICT (sl_no) DO NOTHING;
