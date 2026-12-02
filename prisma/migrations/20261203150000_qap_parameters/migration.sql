-- QAP parameter engine (Puja 01-12-2026, Ceebuild_QAP_Inspection_Database_Spec + CB/QAP/MSDSS/001 Rev 3
-- spec): template / order parameter sets -> QAP lines -> parameters, inspection events + values per
-- line at its scope (RM lot / fab lot / galv lot / consignment / order), settings. Additive only.
-- Generated from QAP_CB-QAP-MSDSS-001_Rev3_spec.json. Text never contains a literal semicolon
-- (E-strings with \x3B) because the migration runner splits statements on it.

CREATE TABLE IF NOT EXISTS qap_param_settings (
  key             TEXT PRIMARY KEY,
  value           NUMERIC(14,3) NOT NULL,
  label           TEXT,
  updated_by_name TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO qap_param_settings (key, value, label) VALUES
  ('SAMPLE_PCT', 10, 'Sample size for "10%" QAP lines (% of the lot pieces)'),
  ('FLAG_SHORTFALL', 1, 'Show QAP-line sampling shortfalls and missing evidence as TO BE ARRANGED (1 = on, 0 = off)'),
  ('BLANK_ROWS', 12, 'Rows on the blank shop-floor formats (F-01..F-08)')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS qap_param_sets (
  id                  SERIAL PRIMARY KEY,
  code                TEXT NOT NULL,
  qap_no              TEXT NOT NULL,
  rev                 TEXT NOT NULL DEFAULT '0',
  order_id            INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  product_family      TEXT NOT NULL,
  title               TEXT,
  match_keywords      TEXT,
  status              TEXT NOT NULL DEFAULT 'DRAFT',
  source_set_id       INTEGER REFERENCES qap_param_sets(id) ON DELETE SET NULL,
  client_approval_ref TEXT,
  approved_on         DATE,
  pdf_key             TEXT,
  spec_meta           JSONB NOT NULL DEFAULT '{}',
  created_by_name     TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at          TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS qap_param_sets_master_code_uq ON qap_param_sets(code) WHERE order_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS qap_param_sets_order_uq ON qap_param_sets(order_id) WHERE order_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS qap_param_lines (
  id               SERIAL PRIMARY KEY,
  set_id           INTEGER NOT NULL REFERENCES qap_param_sets(id) ON DELETE CASCADE,
  sl               TEXT NOT NULL,
  stage_no         INTEGER NOT NULL,
  stage_title      TEXT NOT NULL,
  app_stage        TEXT NOT NULL,
  component        TEXT NOT NULL,
  characteristic   TEXT,
  cls              TEXT,
  check_type       TEXT,
  quantum_text     TEXT,
  sampling_basis   TEXT NOT NULL DEFAULT 'NONE',
  sampling_min     INTEGER,
  norms            TEXT,
  record_text      TEXT,
  format_code      TEXT,
  m_role           TEXT,
  c_role           TEXT,
  stage_gate_text  TEXT,
  recorded_against JSONB NOT NULL DEFAULT '[]',
  lot_type         TEXT NOT NULL DEFAULT 'ORDER',
  sort_order       INTEGER NOT NULL DEFAULT 0,
  UNIQUE (set_id, sl)
);

CREATE TABLE IF NOT EXISTS qap_params (
  id              SERIAL PRIMARY KEY,
  line_id         INTEGER NOT NULL REFERENCES qap_param_lines(id) ON DELETE CASCADE,
  code            TEXT NOT NULL,
  name            TEXT NOT NULL,
  ptype           TEXT NOT NULL,
  unit            TEXT,
  min_value       NUMERIC(16,4),
  max_value       NUMERIC(16,4),
  target          TEXT,
  expected        TEXT,
  rule_text       TEXT,
  rule_fn         TEXT,
  tol_minus       NUMERIC(16,4),
  tol_plus        NUMERIC(16,4),
  per_scope       TEXT NOT NULL,
  evidence        BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  remarks         TEXT,
  updated_by_name TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (line_id, code)
);

CREATE TABLE IF NOT EXISTS qap_inspection_events (
  id                 SERIAL PRIMARY KEY,
  order_id           INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  set_id             INTEGER NOT NULL REFERENCES qap_param_sets(id) ON DELETE CASCADE,
  line_id            INTEGER NOT NULL REFERENCES qap_param_lines(id) ON DELETE CASCADE,
  sl                 TEXT NOT NULL,
  app_stage          TEXT NOT NULL,
  lot_type           TEXT NOT NULL,
  lot_id             INTEGER,
  lot_label          TEXT,
  mark_no            TEXT,
  sub_ref            TEXT,
  heat_no            TEXT,
  machine_code       TEXT,
  production_card_id INTEGER,
  sample_count       INTEGER NOT NULL DEFAULT 1,
  event_date         DATE NOT NULL,
  inspector          TEXT,
  witnessed_by       TEXT,
  instrument_no      TEXT,
  inspection_call_id INTEGER,
  status             TEXT NOT NULL DEFAULT 'PASS',
  violations         JSONB NOT NULL DEFAULT '[]',
  ncr_ids            JSONB NOT NULL DEFAULT '[]',
  remarks            TEXT,
  file_key           TEXT,
  file_name          TEXT,
  voided_at          TIMESTAMPTZ,
  void_reason        TEXT,
  created_by_name    TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS qap_inspection_events_order_idx ON qap_inspection_events(order_id, line_id);
CREATE INDEX IF NOT EXISTS qap_inspection_events_lot_idx ON qap_inspection_events(lot_type, lot_id);

CREATE TABLE IF NOT EXISTS qap_inspection_values (
  id          SERIAL PRIMARY KEY,
  event_id    INTEGER NOT NULL REFERENCES qap_inspection_events(id) ON DELETE CASCADE,
  param_id    INTEGER REFERENCES qap_params(id) ON DELETE SET NULL,
  param_code  TEXT NOT NULL,
  value_text  TEXT,
  value_num   NUMERIC(16,4),
  value_list  JSONB,
  ok          BOOLEAN
);
CREATE INDEX IF NOT EXISTS qap_inspection_values_event_idx ON qap_inspection_values(event_id);

-- Master template: CB/QAP/MSDSS/001 Rev 3 (7 stages, 40 lines, 165 parameters).

INSERT INTO qap_param_sets (code, qap_no, rev, order_id, product_family, title, match_keywords, status, approved_on, spec_meta, created_by_name) VALUES
  (E'MSDSS-GI-STRUCTURES', E'CB/QAP/MSDSS/001', E'3', NULL, 'GI_STRUCTURES', E'Steel Supporting Structures for 33/11.5 kV MSDSS – Chheligada Irrigation Project', E'MSDSS, substation, switchyard, structure, structures, supporting, GI, galvanized, galvanised, pole, LA, lightning, transformer, gantry', 'APPROVED', DATE '2026-12-01', E'{"meta": {"qap_no": "CB/QAP/MSDSS/001", "rev": "3", "date": "01-12-2026", "status": "FOR PURCHASER APPROVAL", "logo": "/home/claude/qap/std/ceebuild_logo.png", "title": "Steel Supporting Structures for 33/11.5 kV MSDSS – Chheligada Irrigation Project", "footer_ref": "Ref. Dwg: LCC-IRP-GJM-CHHELIGADA-MSDSS-RC-01 R0", "order_id": 5, "docket": "CEE-000523", "po_no": "42008150", "client": "LCC Engineering Pvt. Ltd."}, "document_control": [["QAP No. / Rev.", "CB/QAP/MSDSS/001 · Rev. 3 (supersedes Rev. 2 of 01-12-2026: steel make – standard makes as per IS, confirmation point 1 and clause 1.1)"], ["Project", "Chheligada Irrigation Project – 33/11.5 kV MSDSS (PO project name: Chelligada\x3B project code 7100)"], ["Client", "Govt. of Odisha, Department of Water Resources"], ["Main contractor", "LCC Projects Ltd., Ahmedabad"], ["Purchaser (PO issuer)", "LCC Engineering Pvt. Ltd. – PO No. 42008150 dated 01-10-2026, Rev. 0"], ["Proof consultant", "MaRS Planning & Engineering Services Pvt. Ltd."], ["Manufacturer / Supplier", "Ceebuild Company Private Limited, 307 Swaika Centre, Pollock Street, Kolkata 700001. Factory: Clipcon Complex, NH-6, Dhulagarh, Sankrail, Howrah 711302"], ["Item", "Steel supporting structures for MSDSS: 4-pole, 8-pole (33 kV incoming), Transformer LA and Lightning Spike structures, with fasteners, foundation bolts and PT junction-box post"], ["Reference drawing", "LCC-IRP-GJM-CHHELIGADA-MSDSS-RC-01, Rev. R0, Sheets 01–07 (approved, CE & BM, RBVN Basin, Berhampur, 11-05-2026)"], ["Reference BOM", "MSDSS Detailed BOM Rev. 1 with Junction Boxes"], ["Design basis (per drawing)", "IS 800:2007"]], "scope": {"text": ["The scope covers 11,764.98 kg (11.765 MT) of hot-dip galvanized structural steel across four assemblies, per the weights printed on the approved drawing BOMs. This equals PO items 1–3: structures 11,605.82 kg plus 50 NB pipe 61 kg and 25 NB pipe 98 kg (about 0.16 kg rounding). The pipes are included in the assembly weights below and priced separately in the PO."], "table": {"header": ["Assembly", "Drawing sheet", "Main sections", "Steel weight (kg)"], "rows": [["4-Pole supporting structure (per set)", "02", "ISMC 200/125/100/75, L 90×90×6, L 75×75×6, L 50×50×6, 50 NB (M) pipe, plates 3–25 mm", "4,119.10"], ["8-Pole supporting structure, 33 kV incoming", "03–05", "ISMC 150/100, L 75×75×6, 25 NB pipe, plates 3–25 mm", "6,905.15"], ["Transformer LA structure (per set)", "06", "ISMC 150/125/100, L 75×75×6, plates 8–25 mm", "381.51"], ["LA structure of Lightning Spike (per set)", "06", "ISMC 200, 50 NB pipe, plates 3–25 mm", "359.22"], ["<b>Total</b>", "", "", "<b>11,764.98</b>"]]}, "bullets_title": "Bought-out items in scope (PO Annexure I):", "bullets": ["Structural fasteners, Grade 4.6, with nuts and washers: M12 × 50 (20 nos), M14 × 50 (24 nos), M16 × 50 (118 nos). Total 162 nos.", "Mounting fasteners for surge monitor, PT, CT, isolator, ISO box and spike: M10 × 60 (24), M10 × 80 (24), M12 × 60 (8), M12 × 80 (12), M14 × 80 (12), M16 × 100 (6). Total 86 nos.", "Plates: cut to size by a sub-supplier from standard-make IS 2062 plate and checked at receipt (1.10).", "PT junction-box support post (hot-dip galvanized) with 4 nos. M8 fixing\x3B ISO box fixing for 2 locations on the 4-pole structure."]}, "standards_note": "Standards marked * are called up in the approved drawing notes\x3B the rest are the related product and test standards applied for inspection. Latest revisions apply unless the drawing states a year.", "standards": [["IS 2062:2011 E250 Grade B*", "Structural steel sections and plates"], ["IS 808 / IS 1852", "Section dimensions and rolling tolerances"], ["IS 1239 (Part 1)", "MS pipes, medium class (25 NB and 50 NB)"], ["IS 800:2007*", "Design basis"], ["IS 7215", "Tolerances for fabrication of steel structures"], ["IS 816:1969 / IS 814", "Metal arc welding (SMAW) and covered electrodes"], ["IS 6419 / IS 6560 / IS 15769 (ISO 14341)", "Solid wire for MIG/MAG welding"], ["IS 822", "Inspection of welds"], ["IS 2629* / ISO 1461* / IS 4759*", "Hot-dip galvanizing of fabricated steel"], ["IS 2633 / IS 6745", "Uniformity (Preece) test and mass of zinc coating"], ["IS 209", "Zinc ingots for galvanizing"], ["IS 1363 / IS 1367 / IS 2016", "Hex bolts and nuts (Grade 4.6), properties, washers"], ["IS 1573* / ASTM B633*", "Electro-plated zinc coating on fasteners"], ["IS 5624", "Foundation bolts"], ["IS 2500 (Part 1)", "Sampling plans"]], "plan_intro": "The plan has seven stages with two hold points: release for galvanizing (4.1) and dispatch clearance (7.1). Record formats are listed in Annexure A.", "general_provisions": [["8.1 Inspection call", "Ceebuild gives 3 working days'' written notice of each witness (W) or hold (H) point to the Purchaser and the TPI. If neither attends by the notice date, work proceeds and the records are sent to the Purchaser. This does not apply to the Dispatch Clearance Certificate at 7.1, which the PO makes mandatory."], ["8.2 Place of inspection", "Stages 1–4 and 6–7: Ceebuild factory, Dhulagarh. Stage 5: Ceebuild''s empanelled galvanizer''s works, Howrah (named in the inspection call). Laboratory tests: NABL-accredited laboratory."], ["8.3 Calibration", "Measuring tapes, steel rules, vernier callipers, try squares and the coating thickness gauge are in calibration with traceable certificates. The instrument list with calibration due dates is kept in the QA dossier (F-09)."], ["8.4 Non-conformance", "A non-conformance is recorded on an NCR (F-10) and the item is marked and kept apart. Concession is given only by the Purchaser or TPI. Items that fail the coating checks are stripped and re-galvanized once, then re-inspected."], ["8.5 Sub-suppliers", "The galvanizer, the plate cutting sub-supplier and the testing laboratory are selected by Ceebuild. Their works are open to the Purchaser and TPI."], ["8.6 Records and revisions", "The QA dossier is kept for at least 5 years. This QAP is revised and resubmitted for approval for any change in drawing or BOM revision."]], "formats_note": "Ceebuild issues these formats before production starts. Blank formats are available to the Purchaser on request.", "formats": [{"code": "F-01", "title": "Incoming inspection report (steel, pipes, cut plates, fasteners, foundation bolts)", "clauses": "1.3, 1.4, 1.7, 1.10, 6.2, 6.3"}, {"code": "F-02", "title": "Layout, cutting and drilling report", "clauses": "2.2–2.5, 2.7"}, {"code": "F-03", "title": "Fit-up report", "clauses": "2.6"}, {"code": "F-04", "title": "Weld inspection report", "clauses": "3.1"}, {"code": "F-05", "title": "Welding consumable register", "clauses": "1.5"}, {"code": "F-06", "title": "Dimensional, trial assembly and piece-marking report", "clauses": "4.1–4.3"}, {"code": "F-07", "title": "Galvanizing inspection report", "clauses": "5.3–5.8"}, {"code": "F-08", "title": "Final inspection report", "clauses": "7.1"}, {"code": "F-09", "title": "Instrument calibration list", "clauses": "8.3", "params": [{"code": "INSTR_ID", "name": "Instrument ID", "type": "text", "per": "instrument"}, {"code": "TYPE", "name": "Type / range / least count", "type": "text", "per": "instrument"}, {"code": "CERT_NO", "name": "Calibration certificate no.", "type": "text", "per": "instrument", "evidence": true}, {"code": "CAL_DATE", "name": "Calibrated on", "type": "date", "per": "instrument"}, {"code": "DUE_DATE", "name": "Due on", "type": "date", "per": "instrument"}, {"code": "AGENCY", "name": "Calibration agency (NABL)", "type": "text", "per": "instrument"}]}, {"code": "F-10", "title": "Non-conformance report (NCR) and NCR log", "clauses": "8.4", "params": [{"code": "NCR_NO", "name": "NCR no.", "type": "text", "per": "ncr"}, {"code": "CLAUSE", "name": "QAP clause", "type": "text", "per": "ncr"}, {"code": "DESC", "name": "Non-conformance", "type": "text", "per": "ncr"}, {"code": "DISPOSITION", "name": "Disposition", "type": "enum", "per": "ncr", "expected": "REWORK / REJECT / CONCESSION / RE-GALVANIZE"}, {"code": "APPROVED_BY", "name": "Concession by (Purchaser / TPI)", "type": "text", "per": "ncr", "evidence": true}]}], "confirmations_note": "Unless advised within 3 working days of this QAP, Ceebuild will proceed on the assumptions stated below.", "confirmations": ["<b>Steel make:</b> Structural steel will be of standard makes conforming to IS 2062:2011 E250 Gr. B (sections to IS 808, pipes to IS 1239 Pt 1), supplied with mill test certificates. Any lot without a traceable TC is tested at a NABL laboratory before inspection (1.2).", "<b>Zinc coating on thin plates:</b> Note 12 calls for 610 g/m² average on all members, while note 15 ties 86 µm to plates over 5 mm. Please confirm whether the 3 mm and 6 mm plates follow 610 g/m² or the ISO 1461 values for their thickness. Assumed: ISO 1461 values for the thickness.", "<b>8-pole BOM items:</b> Plate thickness is unclear in the scan for items 6, 11 and 15, and dimensions need confirmation for items 28 and 31 (sheet 05), unless already covered by the clarification sheet of 08-10-2026.", "<b>Junction boxes:</b> Enclosure size, IP rating and gland plate for the ISO box (2 nos.) and PT junction box are not on the drawing\x3B only fixing arrangements are in this QAP. Vendor GA is required.", "<b>Electrical fixing details:</b> Per drawing important note 1, equipment mounting holes are finalised after receipt of vendor documents\x3B any change will be incorporated before shop drawing approval (2.1).", "<b>Fastener coating:</b> The drawing allows electro-plated or hot-dip galvanized fasteners. Assumed: electro-plated to ASTM B633 Fe/Zn 8 for structural and mounting fasteners\x3B hot-dip galvanized available on request. Foundation bolts are hot-dip galvanized as per PO item 4.", "<b>QAP format:</b> The PO allows Ceebuild to accept a QAP provided by the Purchaser. If the Department has its own format, Ceebuild will transpose this plan into it."], "approval": {"columns": ["Prepared by", "Reviewed by", "Approved by"], "organisations": ["Ceebuild (Manufacturer)", "LCC Engineering Pvt. Ltd. / LCC Projects Ltd. (Purchaser)", "Client / Consultant"]}}'::jsonb, 'Seed (Puja Rev 3 spec)')
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'1.1', 1, E'Raw material and bought-out items', E'RECEIPT', E'Structural steel: ISMC 75/100/125/150/200, angles 50/75/90, plates 3–25 mm', E'Chemical composition and mechanical properties\x3B standard make', E'CR', E'Review of mill test certificate\x3B correlation of TC to the material by heat number where marked, otherwise by supply invoice and section size', E'100% of lots with TC', E'EACH_LOT', 1, E'IS 2062:2011 E250 Gr. B: C ≤ 0.22%, Mn ≤ 1.50%, S ≤ 0.045%, P ≤ 0.045%, CE ≤ 0.41\x3B UTS ≥ 410 MPa\x3B YS ≥ 250 MPa (< 20 mm), ≥ 240 MPa (20–40 mm)\x3B elongation ≥ 23%. Steel of standard makes as per IS 2062', E'Mill TC\x3B material receipt register', NULL, E'P', E'V', NULL, E'["order", "po_item", "rm_receipt", "supplier", "supplier_invoice", "section", "rm_lot", "heat_no"]'::jsonb, E'RM_LOT', 10
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'TC_NO', E'Mill TC number', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', TRUE, 1),
  (E'MAKE', E'Make (mill)', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 2),
  (E'HEAT_NO', E'Heat / cast number (if marked)', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 3),
  (E'CORR_BASIS', E'TC correlated by', E'enum', NULL, NULL::numeric, NULL::numeric, NULL, E'HEAT / INVOICE+SECTION', NULL, NULL, E'rm_lot', FALSE, 4),
  (E'C', E'Carbon', E'number', E'%', NULL::numeric, 0.22::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 5),
  (E'MN', E'Manganese', E'number', E'%', NULL::numeric, 1.5::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 6),
  (E'S', E'Sulphur', E'number', E'%', NULL::numeric, 0.045::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 7),
  (E'P', E'Phosphorus', E'number', E'%', NULL::numeric, 0.045::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 8),
  (E'CE', E'Carbon equivalent', E'number', NULL, NULL::numeric, 0.41::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 9),
  (E'UTS', E'Tensile strength', E'number', E'MPa', 410.0::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 10),
  (E'YS', E'Yield strength', E'number', E'MPa', NULL::numeric, NULL::numeric, NULL, NULL, E'≥ 250 (t < 20 mm)\x3B ≥ 240 (20–40 mm)', NULL, E'rm_lot', FALSE, 11),
  (E'EL', E'Elongation', E'number', E'%', 23.0::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 12),
  (E'RESULT', E'TC accepted', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 13)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'1.1' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'1.2', 1, E'Raw material and bought-out items', E'RECEIPT', E'Structural steel without a traceable mill TC (stock, offcut or lots received without TC)', E'Chemical and mechanical properties', E'CR', E'Sample drawn in Purchaser/TPI presence (or with records if not attended) and tested at a NABL laboratory. Material is used only after the result meets 1.1', E'1 sample per section size per lot', E'ONE_PER_SECTION_PER_LOT', 1, E'As 1.1. Tested lots are tagged with the lab report no. and kept separate', E'NABL lab report\x3B stock issue slip', NULL, E'P', E'W/V', E'Not blocking: a lot without a traceable TC can be issued to production\x3B it is flagged NABL TEST TO BE ARRANGED on the lot, the production cards and the order compliance view until the NABL report is uploaded. It must be arranged BEFORE the inspection offer: the inspection call / offer to the client for material from that lot cannot be raised while the flag is open', E'["order", "po_item", "rm_receipt", "supplier", "supplier_invoice", "section", "rm_lot", "heat_no"]'::jsonb, E'RM_LOT', 20
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'SAMPLE_ID', E'Sample tag no.', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 1),
  (E'SAMPLE_WITNESS', E'Sample drawn in presence of', E'enum', NULL, NULL::numeric, NULL::numeric, NULL, E'PURCHASER / TPI / NOT ATTENDED', NULL, NULL, E'sample', FALSE, 2),
  (E'LAB', E'NABL laboratory', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 3),
  (E'LAB_REPORT_NO', E'Lab report no. and date', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', TRUE, 4),
  (E'C', E'Carbon', E'number', E'%', NULL::numeric, 0.22::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 5),
  (E'MN', E'Manganese', E'number', E'%', NULL::numeric, 1.5::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 6),
  (E'S', E'Sulphur', E'number', E'%', NULL::numeric, 0.045::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 7),
  (E'P', E'Phosphorus', E'number', E'%', NULL::numeric, 0.045::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 8),
  (E'CE', E'Carbon equivalent', E'number', NULL, NULL::numeric, 0.41::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 9),
  (E'UTS', E'Tensile strength', E'number', E'MPa', 410.0::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 10),
  (E'YS', E'Yield strength', E'number', E'MPa', NULL::numeric, NULL::numeric, NULL, NULL, E'≥ 250 (t < 20 mm)\x3B ≥ 240 (20–40 mm)', NULL, E'sample', FALSE, 11),
  (E'EL', E'Elongation', E'number', E'%', 23.0::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 12),
  (E'RESULT', E'NABL result', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 13)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'1.2' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'1.3', 1, E'Raw material and bought-out items', E'RECEIPT', E'Structural steel', E'Dimensions, unit weight, surface (laminations, pitting, cracks, heavy rust)', E'MA', E'Visual and measurement', E'Sampling per IS 2500 Pt 1', E'IS2500_TABLE', NULL, E'IS 808, IS 1852 tolerances\x3B unit weight per BOM (ISMC 200 = 22.3, ISMC 150 = 16.8, ISMC 125 = 13.1, ISMC 100 = 9.56, ISMC 75 = 7.14 kg/m)', E'Incoming inspection report (F-01)', E'F-01', E'P', E'V', E'Length outside tolerance triggers vendor email + WhatsApp', E'["order", "po_item", "rm_receipt", "supplier", "supplier_invoice", "section", "rm_lot", "heat_no"]'::jsonb, E'RM_LOT', 30
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'DEPTH', E'Depth / leg', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 808 nominal ± IS 1852', NULL, E'sample', FALSE, 1),
  (E'FLANGE_W', E'Flange width', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 808 nominal ± IS 1852', NULL, E'sample', FALSE, 2),
  (E'WEB_T', E'Web / leg thickness', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 808 nominal ± IS 1852', NULL, E'sample', FALSE, 3),
  (E'LENGTH', E'Length of piece', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'as ordered (receipt length check)', NULL, E'piece', FALSE, 4),
  (E'WEIGHT', E'Weighed mass of sample pieces', E'number', E'kg', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 5),
  (E'UNIT_WT', E'Unit weight (computed)', E'number', E'kg/m', NULL::numeric, NULL::numeric, NULL, NULL, E'within IS 1852 mass tolerance of IS 808 value', NULL, E'sample', FALSE, 6),
  (E'SURFACE_OK', E'Free of laminations, pitting, cracks, heavy rust', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 7),
  (E'PCS_RECEIVED', E'Pieces received vs challan', E'number', E'nos', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 8)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'1.3' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'1.4', 1, E'Raw material and bought-out items', E'RECEIPT', E'MS pipes 25 NB, 50 NB (M)', E'Dimensions, wall thickness, TC, make', E'MA', E'Measurement\x3B TC review', E'10% per lot', E'PCT', NULL, E'IS 1239 Pt 1, medium class', E'TC\x3B F-01', E'F-01', E'P', E'V', NULL, E'["order", "po_item", "rm_receipt", "supplier", "supplier_invoice", "section", "rm_lot", "heat_no"]'::jsonb, E'RM_LOT', 40
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'TC_NO', E'Pipe TC number', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', TRUE, 1),
  (E'OD', E'Outside diameter', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 1239 Pt 1 medium: 25 NB 33.3–34.2\x3B 50 NB 59.7–60.8', NULL, E'sample', FALSE, 2),
  (E'WALL_T', E'Wall thickness', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 1239 Pt 1 medium: 25 NB 3.2\x3B 50 NB 3.6 (−10%)', NULL, E'sample', FALSE, 3),
  (E'UNIT_WT', E'Unit weight', E'number', E'kg/m', NULL::numeric, NULL::numeric, NULL, NULL, E'25 NB 2.41\x3B 50 NB 5.03 (±10% single length)', NULL, E'sample', FALSE, 4),
  (E'RESULT', E'Lot accepted', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 5)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'1.4' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'1.5', 1, E'Raw material and bought-out items', E'RECEIPT', E'Welding consumables', E'IS 814 electrodes (SMAW)\x3B solid wire and shielding gas (MIG)\x3B batch TC\x3B storage and baking', E'MA', E'Review and visual', E'Each batch', E'EACH_BATCH', 1, E'IS 814 / IS 6419 / ISO 14341\x3B compatible with E250 parent metal\x3B electrodes baked per maker''s instructions', E'Consumable register (F-05)\x3B TC', E'F-05', E'P', E'V', NULL, E'["rm_receipt", "batch"]'::jsonb, E'ORDER', 50
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'CONSUMABLE', E'Electrode / wire classification', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'batch', FALSE, 1),
  (E'BATCH_NO', E'Batch no.', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'batch', FALSE, 2),
  (E'TC_NO', E'Batch TC', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'batch', TRUE, 3),
  (E'BAKED', E'Baked / stored per maker''s instructions', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'batch', FALSE, 4)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'1.5' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'1.6', 1, E'Raw material and bought-out items', E'RECEIPT', E'Bolts, nuts, washers (M10–M16), Grade 4.6', E'Grade marking, dimensions, proof load, tensile, hardness', E'CR', E'Review of TC\x3B sample tests', E'Sampling per IS 1367 / IS 2500', E'IS2500_TABLE', NULL, E'IS 1363, IS 1367 (property class 4.6 / nut class 4), IS 2016', E'Maker''s TC\x3B test report', NULL, E'P', E'W/V', NULL, E'["order", "po_item", "rm_receipt", "supplier", "supplier_invoice", "section", "rm_lot", "heat_no"]'::jsonb, E'RM_LOT', 60
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'SIZE', E'Size', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', FALSE, 1),
  (E'TC_NO', E'Maker''s TC / NABL report no.', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', TRUE, 2),
  (E'HEAD_MARK', E'4.6 head marking present', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 3),
  (E'PROOF_LOAD', E'Proof load test', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, E'IS 1367 Pt 3, class 4.6', NULL, E'sample', FALSE, 4),
  (E'UTS', E'Tensile strength', E'number', E'MPa', 400.0::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 5),
  (E'HARDNESS', E'Hardness', E'number', E'HV', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 1367 Pt 3, class 4.6: 120–220 HV', NULL, E'sample', FALSE, 6)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'1.6' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'1.7', 1, E'Raw material and bought-out items', E'RECEIPT', E'Foundation bolts M20 × 615 (anchor plate 60×60×10) and M16 × 515 (50×50×10) where called up — made in-house', E'Round bar and anchor plate material\x3B cut length, thread length and fit, anchor plate size, weld 8 mm\x3B hot-dip galvanized (PO item 4)', E'MA', E'Raw material TC review (1.1 / 1.2)\x3B measurement, thread gauge and visual after manufacture', E'10% per lot (dimensions, thread)\x3B 100% visual', E'PCT', NULL, E'Drawing sheet 01 anchor schedule\x3B IS 5624\x3B IS 2062 E250\x3B Grade 4.6', E'TC\x3B F-01', E'F-01', E'P', E'V', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 70
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'BAR_TC', E'Round bar TC / lab report', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', TRUE, 1),
  (E'LENGTH', E'Overall length', E'number', E'mm', NULL::numeric, NULL::numeric, E'615 / 515', NULL, NULL, NULL, E'sample', FALSE, 2),
  (E'THREAD_L', E'Thread length', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'per drawing sheet 01', NULL, E'sample', FALSE, 3),
  (E'THREAD_GAUGE', E'Thread gauge go / no-go', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 4),
  (E'PLATE_SIZE', E'Anchor plate size', E'text', NULL, NULL::numeric, NULL::numeric, NULL, E'60×60×10 / 50×50×10', NULL, NULL, E'sample', FALSE, 5),
  (E'WELD', E'Weld size', E'number', E'mm', 8.0::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 6),
  (E'VISUAL_OK', E'Visual', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 7)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'1.7' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'1.8', 1, E'Raw material and bought-out items', E'RECEIPT', E'Zinc for galvanizing', E'Purity', E'MA', E'Review of TC', E'Each lot', E'EACH_LOT', 1, E'IS 209 / ISO 1461 (total impurities ≤ 1.5%)', E'Galvanizer''s TC', NULL, E'V', E'V', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 80
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'ZINC_TC', E'Galvanizer''s zinc TC', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'galv_lot', TRUE, 1),
  (E'ZN_PURITY', E'Zinc purity', E'number', E'%', 98.5::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'galv_lot', FALSE, 2)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'1.8' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'1.9', 1, E'Raw material and bought-out items', E'RECEIPT', E'Foundation-bolt templates (if supplied)', E'Hole pitch, hole diameter, plate size', E'CR', E'Measurement against drawing\x3B each bolt group fitted to its template', E'100%', E'ALL', NULL, E'Drawing sheet 01\x3B pitch within ±1 mm unless the drawing states otherwise', E'Template inspection report', NULL, E'P', E'V', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 90
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'PITCH_DEV', E'Hole pitch deviation (max of all holes)', E'number', E'mm', NULL::numeric, 1.0::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 1),
  (E'HOLE_DIA', E'Hole diameter', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'per drawing sheet 01', NULL, E'piece', FALSE, 2),
  (E'FIT_OK', E'Bolt group fits template', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 3)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'1.9' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'1.10', 1, E'Raw material and bought-out items', E'RECEIPT', E'Bought-out cut plates (cut to size by sub-supplier)', E'Thickness, length × width, squareness, edge condition (no notches, burrs, laminations)\x3B mill TC of parent plate\x3B quantity by mark', E'MA', E'Measurement and visual at receipt against the cutting list\x3B TC review', E'100% thickness by size\x3B 10% dimensions per mark\x3B 100% count', E'PCT', NULL, E'IS 2062 E250\x3B IS 1852 thickness tolerance\x3B cutting list\x3B ±2 mm on cut size unless the drawing states otherwise. Pieces without TC follow 1.2', E'F-01\x3B plate receipt list', E'F-01', E'P', E'V', NULL, E'["order", "po_item", "rm_receipt", "supplier", "supplier_invoice", "section", "rm_lot", "heat_no", "bom_mark"]'::jsonb, E'RM_LOT', 100
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'MARK', E'BOM mark', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 1),
  (E'THICK', E'Thickness', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'nominal ± IS 1852', NULL, E'sample', FALSE, 2),
  (E'LEN_DEV', E'Length deviation', E'number', E'mm', -2.0::numeric, 2.0::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 3),
  (E'WID_DEV', E'Width deviation', E'number', E'mm', -2.0::numeric, 2.0::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 4),
  (E'EDGE_OK', E'Edges free of notches, burrs, laminations', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 5),
  (E'COUNT', E'Count vs cutting list', E'number', E'nos', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'bom_mark', FALSE, 6),
  (E'PARENT_TC', E'Parent plate TC', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'rm_lot', TRUE, 7)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'1.10' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'2.1', 2, E'Pre-fabrication and fabrication', E'PRODUCTION', E'Shop drawings and cutting list', E'Conformity to approved drawing and BOM', E'CR', E'Document review\x3B cutting list checked against the approved BOM before cutting starts', E'100%', E'ALL', NULL, E'Drawing LCC-IRP-GJM-CHHELIGADA-MSDSS-RC-01 R0, Sheets 01–07\x3B BOM Rev. 1', E'Approved shop drawings', NULL, E'P', E'V', E'Production cards cannot be issued until CUTLIST_OK = PASS', E'["order", "po_item"]'::jsonb, E'ORDER', 110
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'DWG_REV', E'Approved drawing no. and revision', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'order', FALSE, 1),
  (E'BOM_REV', E'BOM revision', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'order', FALSE, 2),
  (E'CUTLIST_OK', E'Cutting list checked against BOM', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'order', FALSE, 3),
  (E'CHECKED_BY', E'Checked by', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'order', FALSE, 4)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'2.1' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'2.2', 2, E'Pre-fabrication and fabrication', E'PRODUCTION', E'Full-scale layout', E'Cut length of members and shape/size of gusset plates', E'MA', E'Layout on shop floor and measurement', E'First piece of each mark', E'FIRST_PIECE', NULL, E'Drawing note 5', E'Layout record (F-02)', E'F-02', E'P', E'W', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 120
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'LAYOUT_LEN_DEV', E'Layout length deviation', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 7215', NULL, E'bom_mark', FALSE, 1),
  (E'GUSSET_OK', E'Gusset shape / size as drawing', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'bom_mark', FALSE, 2)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'2.2' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'2.3', 2, E'Pre-fabrication and fabrication', E'PRODUCTION', E'Marking and cutting', E'Cut length, squareness, edge finish\x3B order tag transferred to cut pieces', E'MA', E'Measurement and visual', E'100% (main members), 10% (others)', E'ALL', NULL, E'Drawing\x3B IS 7215 tolerances\x3B edges free of burrs and notches', E'Cutting report (F-02)', E'F-02', E'P', E'V', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot", "machine", "rm_lot"]'::jsonb, E'FAB_LOT', 130
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'CUT_LEN', E'Cut length measured', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'drawing length ± IS 7215', NULL, E'piece', FALSE, 1),
  (E'SQUARE_OK', E'Squareness', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 2),
  (E'EDGE_OK', E'Edge free of burrs / notches', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 3),
  (E'TAG_OK', E'Order tag transferred', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 4),
  (E'RM_LOT', E'RM lot used (links 1.1 / 1.2)', E'ref', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 5)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'2.3' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'2.4', 2, E'Pre-fabrication and fabrication', E'PRODUCTION', E'Drilling / punching', E'Hole diameter, pitch, gauge, edge distance, burrs', E'CR', E'Measurement with template', E'100% (base plates, splices), 10% (others)', E'ALL', NULL, E'Drawing (e.g. 24 Ø for M20 foundation bolts, 18 Ø for M16, 12 Ø for M10, 10 Ø for M8 PT JB fixing)\x3B IS 7215', E'F-02', E'F-02', E'P', E'V', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot", "machine"]'::jsonb, E'FAB_LOT', 140
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'HOLE_DIA', E'Hole diameter', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'per drawing', NULL, E'piece', FALSE, 1),
  (E'PITCH_DEV', E'Pitch deviation', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 7215', NULL, E'piece', FALSE, 2),
  (E'GAUGE_DEV', E'Gauge deviation', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 7215', NULL, E'piece', FALSE, 3),
  (E'EDGE_DIST', E'Edge distance', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'per drawing', NULL, E'piece', FALSE, 4),
  (E'BURR_FREE', E'Burr free', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 5)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'2.4' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'2.5', 2, E'Pre-fabrication and fabrication', E'PRODUCTION', E'Drain and vent holes', E'2 nos. 50 mm opposite at bottom of every column\x3B vent/drain holes in pipes and closed sections', E'MA', E'Visual and measurement', E'100% of columns and hollow members', E'ALL', NULL, E'Drawing notes 14, 15, 17\x3B View V5–V5\x3B IS 4759 / IS 2629 (venting of hollow sections)', E'F-02', E'F-02', E'P', E'V', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 150
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'DRAIN_COUNT', E'Drain holes', E'number', E'nos', NULL::numeric, NULL::numeric, E'2', NULL, NULL, NULL, E'piece', FALSE, 1),
  (E'DRAIN_DIA', E'Drain hole diameter', E'number', E'mm', NULL::numeric, NULL::numeric, E'50', NULL, NULL, NULL, E'piece', FALSE, 2),
  (E'VENT_OK', E'Vents in pipes / closed sections', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 3)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'2.5' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'2.6', 2, E'Pre-fabrication and fabrication', E'PRODUCTION', E'Fit-up', E'Alignment, root gap, gusset/cleat orientation, base plate squareness to column', E'MA', E'Visual and measurement', E'100%', E'ALL', NULL, E'Drawing\x3B IS 7215', E'Fit-up report (F-03)', E'F-03', E'P', E'W (first of each type)', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 160
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'ALIGN_OK', E'Alignment', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 1),
  (E'ROOT_GAP', E'Root gap', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'per drawing / IS 7215', NULL, E'piece', FALSE, 2),
  (E'ORIENT_OK', E'Gusset / cleat orientation', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 3),
  (E'BP_SQUARE', E'Base plate squareness to column', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 7215', NULL, E'piece', FALSE, 4)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'2.6' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'2.7', 2, E'Pre-fabrication and fabrication', E'PRODUCTION', E'PT junction-box support post', E'415 W × 488 H fixing envelope, 4 × 10 Ø holes for M8, mounting level 1831 mm', E'MA', E'Measurement', E'100%', E'ALL', NULL, E'Drawing sheet 05 PT JB fixing detail and approval remark', E'F-02', E'F-02', E'P', E'W', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 170
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'ENV_W', E'Fixing envelope width', E'number', E'mm', NULL::numeric, NULL::numeric, E'415', NULL, NULL, NULL, E'piece', FALSE, 1),
  (E'ENV_H', E'Fixing envelope height', E'number', E'mm', NULL::numeric, NULL::numeric, E'488', NULL, NULL, NULL, E'piece', FALSE, 2),
  (E'HOLES', E'10 Ø holes', E'number', E'nos', NULL::numeric, NULL::numeric, E'4', NULL, NULL, NULL, E'piece', FALSE, 3),
  (E'MOUNT_LVL', E'Mounting level', E'number', E'mm', NULL::numeric, NULL::numeric, E'1831', NULL, NULL, NULL, E'piece', FALSE, 4)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'2.7' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'3.1', 3, E'Welding', E'PRODUCTION', E'All welds', E'Cracks, porosity, undercut, overlap, incomplete fusion, slag, spatter', E'CR', E'Visual', E'100%', E'ALL', NULL, E'IS 816, IS 822\x3B no cracks\x3B slag and spatter fully removed', E'Weld inspection report (F-04)', E'F-04', E'P', E'W', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 180
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'PROCESS', E'Welding process', E'enum', NULL, NULL::numeric, NULL::numeric, NULL, E'SMAW / MIG', NULL, NULL, E'piece', FALSE, 1),
  (E'WELD_LEN', E'Weld length', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'per drawing', NULL, E'joint', FALSE, 2),
  (E'FILLET', E'Fillet size (record)', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'6 mm unless drawing states otherwise\x3B 8 mm on anchor plates', NULL, E'joint', FALSE, 3),
  (E'CRACK', E'Cracks', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, E'none', NULL, NULL, E'joint', FALSE, 4),
  (E'POROSITY', E'Porosity', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'joint', FALSE, 5),
  (E'UNDERCUT', E'Undercut / overlap', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'joint', FALSE, 6),
  (E'FUSION', E'Incomplete fusion', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'joint', FALSE, 7),
  (E'SLAG_CLEAN', E'Slag and spatter removed', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'joint', FALSE, 8),
  (E'WELDER', E'Welder', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'joint', FALSE, 9)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'3.1' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'4.1', 4, E'Final dimensional inspection before galvanizing', E'PRODUCTION', E'Fabricated members and assemblies', E'Overall length, straightness, twist, hole positions, gusset positions\x3B no oil, paint or weld slag\x3B vent and drain holes in hollow members', E'CR', E'Measurement and visual', E'100% (main members), 10% (others)', E'ALL', NULL, E'Drawing\x3B IS 7215\x3B straightness ≤ L/1000', E'Dimensional report (F-06)', E'F-06', E'P', E'H', E'HOLD: no galvanizing challan for the fab lot until RELEASE is approved', E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 190
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'OAL_DEV', E'Overall length deviation', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 7215', NULL, E'piece', FALSE, 1),
  (E'STRAIGHT', E'Straightness (bow)', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'≤ L/1000', NULL, E'piece', FALSE, 2),
  (E'TWIST', E'Twist', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 7215', NULL, E'piece', FALSE, 3),
  (E'HOLE_POS_OK', E'Hole positions', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 4),
  (E'CLEAN_OK', E'No oil, paint or slag', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 5),
  (E'VENT_OK', E'Vent / drain holes present', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 6),
  (E'RELEASE', E'Release for galvanizing (hold point)', E'approval', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'fab_lot', TRUE, 7)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'4.1' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'4.2', 4, E'Final dimensional inspection before galvanizing', E'PRODUCTION', E'Trial assembly', E'Fit of members, bolt holes matching, overall geometry', E'CR', E'Shop trial assembly', E'One set of each type (4-pole, 8-pole bay, Transformer LA, Lightning Spike)', E'FIXED', 4, E'Drawing sheets 02–06', E'Trial assembly report (F-06)', E'F-06', E'P', E'W', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 200
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'ASSEMBLY', E'Assembly type', E'enum', NULL, NULL::numeric, NULL::numeric, NULL, E'4P / 8P / LA / LS', NULL, NULL, E'assembly', FALSE, 1),
  (E'FIT_OK', E'Members fit', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'assembly', FALSE, 2),
  (E'HOLES_MATCH', E'Bolt holes match', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'assembly', FALSE, 3),
  (E'GEOM_OK', E'Overall geometry', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'assembly', FALSE, 4),
  (E'PHOTO', E'Photo of trial assembly', E'file', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'assembly', TRUE, 5)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'4.2' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'4.3', 4, E'Final dimensional inspection before galvanizing', E'PRODUCTION', E'Piece marking', E'Hard punched piece mark per BOM item no.', E'MA', E'Visual', E'100%', E'ALL', NULL, E'BOM\x3B legible after galvanizing', E'F-06', E'F-06', E'P', E'V', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 210
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'MARK_OK', E'Piece mark punched and legible', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 1)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'4.3' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'4.4', 4, E'Final dimensional inspection before galvanizing', E'PRODUCTION', E'Fabricated weight', E'Lot weight (black) vs BOM theoretical', E'MI', E'Weighment', E'Each lot', E'EACH_LOT', 1, E'BOM\x3B recorded for reconciliation', E'Weighbridge slip', NULL, E'P', E'V', NULL, E'["order", "po_item", "assembly", "bom_mark", "part_id", "production_card", "fab_lot"]'::jsonb, E'FAB_LOT', 220
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'BLACK_WT', E'Weighed black weight', E'number', E'kg', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'fab_lot', TRUE, 1),
  (E'BOM_WT', E'BOM theoretical weight', E'number', E'kg', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'fab_lot', FALSE, 2),
  (E'VAR_PCT', E'Variance (computed)', E'number', E'%', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'fab_lot', FALSE, 3)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'4.4' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'5.1', 5, E'Hot-dip galvanizing of structures', E'GALVANIZING', E'Surface preparation', E'Degreasing, pickling, rinsing, fluxing', E'MA', E'Visual and process log', E'Each batch', E'EACH_BATCH', 1, E'IS 2629\x3B free of oil, scale and rust', E'Galvanizer''s log', NULL, E'P', E'V', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 230
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'PRETREAT_OK', E'Pre-treatment done and logged', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'galv_lot', FALSE, 1),
  (E'LOG', E'Galvanizer''s log', E'file', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'galv_lot', TRUE, 2)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'5.1' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'5.2', 5, E'Hot-dip galvanizing of structures', E'GALVANIZING', E'Galvanizing process', E'Bath temperature, immersion time', E'MA', E'Process log', E'Each batch', E'EACH_BATCH', 1, E'IS 2629', E'Galvanizer''s log', NULL, E'P', E'V', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 240
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'BATH_TEMP', E'Bath temperature', E'number', E'°C', NULL::numeric, NULL::numeric, NULL, NULL, E'IS 2629 (typically 445–460)', NULL, E'galv_lot', FALSE, 1),
  (E'DIP_TIME', E'Immersion time', E'number', E'min', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'galv_lot', FALSE, 2)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'5.2' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'5.3', 5, E'Hot-dip galvanizing of structures', E'GALVANIZING', E'Appearance', E'Bare spots, lumps, runs, flux and ash inclusions, dross, blisters', E'CR', E'Visual', E'100%', E'ALL', NULL, E'IS 2629, IS 4759, ISO 1461\x3B smooth, continuous coating', E'Galvanizing inspection report (F-07)', E'F-07', E'P', E'W', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 250
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'APPEAR_OK', E'Appearance acceptable', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 1),
  (E'DEFECT', E'Defect noted', E'enum', NULL, NULL::numeric, NULL::numeric, NULL, E'NONE / BARE / LUMP / RUN / ASH / DROSS / BLISTER', NULL, NULL, E'piece', FALSE, 2)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'5.3' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'5.4', 5, E'Hot-dip galvanizing of structures', E'GALVANIZING', E'Coating thickness / mass', E'Average and local minimum', E'CR', E'Calibrated magnetic thickness gauge at galvanizer''s works\x3B stripping test at NABL laboratory', E'Thickness per ISO 1461 control sample\x3B stripping 1 test piece per lot', E'EACH_LOT', 1, E'Average 610 g/m² (≈ 86 µm)\x3B local minimum per ISO 1461 Table 2 for the steel thickness (drawing notes 12, 15)\x3B IS 6745 for stripping method', E'F-07\x3B NABL test report', E'F-07', E'P', E'W', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 260
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'STEEL_T', E'Steel thickness of reference piece', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 1),
  (E'DFT_READINGS', E'Thickness readings (≥ 5 per reference area)', E'number_list', E'µm', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 2),
  (E'DFT_LOCAL_MIN', E'Local minimum (computed)', E'number', E'µm', NULL::numeric, NULL::numeric, NULL, NULL, E'ISO 1461 Table 2 for steel thickness', E'MIN_OF:DFT_READINGS|ISO1461_LOCAL:STEEL_T', E'sample', FALSE, 3),
  (E'DFT_AVG', E'Average (computed)', E'number', E'µm', 86.0::numeric, NULL::numeric, NULL, NULL, E'≥ 86 µm (610 g/m²) unless point 2 of confirmation decides otherwise', E'AVG_OF:DFT_READINGS', E'sample', FALSE, 4),
  (E'GAUGE_ID', E'Gauge used (F-09)', E'ref', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 5),
  (E'STRIP_MASS', E'Mass of zinc by stripping (NABL)', E'number', E'g/m²', 610.0::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'galv_lot', FALSE, 6),
  (E'STRIP_REPORT', E'NABL stripping report no.', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'galv_lot', TRUE, 7)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'5.4' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'5.5', 5, E'Hot-dip galvanizing of structures', E'GALVANIZING', E'Uniformity of coating', E'Preece test', E'CR', E'NABL laboratory test', E'Sampling per IS 4759', E'IS4759', NULL, E'IS 2633\x3B 6 dips of 1 min for members without copper deposit', E'NABL test report', E'F-07', E'P', E'V', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 270
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'PREECE_DIPS', E'Dips withstood without copper deposit', E'number', E'dips', 6.0::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 1),
  (E'PREECE_REPORT', E'NABL Preece report no.', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'galv_lot', TRUE, 2)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'5.5' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'5.6', 5, E'Hot-dip galvanizing of structures', E'GALVANIZING', E'Adhesion', E'Coating adhesion', E'MA', E'Knife test / pivoted hammer test at galvanizer''s works', E'Sampling per IS 4759', E'IS4759', NULL, E'IS 2629\x3B no peeling or flaking', E'F-07', E'F-07', E'P', E'W', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 280
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'ADHESION_OK', E'No peeling or flaking', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 1)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'5.6' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'5.7', 5, E'Hot-dip galvanizing of structures', E'GALVANIZING', E'Post-galvanizing condition', E'Distortion, holes free of zinc, straightness', E'MA', E'Visual and measurement', E'100% visual, 10% measured', E'PCT', NULL, E'Drawing\x3B IS 7215\x3B holes cleared without damaging coating', E'F-07', E'F-07', E'P', E'V', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 290
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'DISTORT_OK', E'No distortion', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 1),
  (E'HOLES_CLEAR', E'Holes free of zinc', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 2),
  (E'STRAIGHT', E'Straightness after galvanizing', E'number', E'mm', NULL::numeric, NULL::numeric, NULL, NULL, E'≤ L/1000', NULL, E'piece', FALSE, 3)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'5.7' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'5.8', 5, E'Hot-dip galvanizing of structures', E'GALVANIZING', E'Repair of uncoated areas', E'Area and repair thickness', E'MA', E'Visual and measurement', E'100% of repaired areas', E'ALL', NULL, E'ISO 1461: total uncoated area ≤ 0.5% of surface, each ≤ 10 cm²\x3B zinc-rich repair ≥ 30 µm over local requirement', E'F-07', E'F-07', E'P', E'V', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 300
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'REPAIR_AREA_PCT', E'Total uncoated area', E'number', E'%', NULL::numeric, 0.5::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 1),
  (E'REPAIR_SPOT', E'Largest single area', E'number', E'cm²', NULL::numeric, 10.0::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 2),
  (E'REPAIR_DFT', E'Repair thickness', E'number', E'µm', NULL::numeric, NULL::numeric, NULL, NULL, E'≥ local requirement + 30', NULL, E'piece', FALSE, 3)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'5.8' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'5.9', 5, E'Hot-dip galvanizing of structures', E'GALVANIZING', E'Galvanized weight', E'Lot weight after galvanizing\x3B zinc pick-up vs fabricated weight', E'MI', E'Weighment', E'Each lot', E'EACH_LOT', 1, E'Recorded for reconciliation with 4.4 and PO quantities', E'Weighbridge slip', NULL, E'P', E'V', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 310
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'GALV_WT', E'Galvanized weight', E'number', E'kg', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'galv_lot', TRUE, 1),
  (E'ZN_PICKUP', E'Zinc pick-up (computed vs 4.4)', E'number', E'%', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'galv_lot', FALSE, 2)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'5.9' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'6.1', 6, E'Fasteners and foundation bolts: coating and final check', E'RECEIPT / DISPATCH', E'Bolts, nuts, washers (structural and mounting)', E'Electro-plated zinc thickness', E'MA', E'Coating thickness gauge', E'Sampling per IS 1367', E'IS1367', NULL, E'IS 1573 / ASTM B633, Fe/Zn 8 (min. 8 µm) unless the Purchaser asks for hot-dip galvanized fasteners', E'Test report', NULL, E'P', E'W', NULL, E'["order", "po_item", "rm_receipt", "supplier", "supplier_invoice", "section", "rm_lot", "heat_no"]'::jsonb, E'RM_LOT', 320
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'EP_DFT', E'Zinc thickness', E'number', E'µm', 8.0::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 1)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'6.1' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'6.2', 6, E'Fasteners and foundation bolts: coating and final check', E'RECEIPT / DISPATCH', E'Bolts and nuts', E'Free running of nut after coating, 4.6 head marking', E'MA', E'Hand assembly and visual', E'Sampling per IS 1367', E'IS1367', NULL, E'IS 1363, IS 1367', E'F-01', E'F-01', E'P', E'W', NULL, E'["order", "po_item", "rm_receipt", "supplier", "supplier_invoice", "section", "rm_lot", "heat_no"]'::jsonb, E'RM_LOT', 330
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'NUT_RUNS', E'Nut runs freely', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 1),
  (E'HEAD_MARK', E'4.6 marking', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'sample', FALSE, 2)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'6.2' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'6.3', 6, E'Fasteners and foundation bolts: coating and final check', E'RECEIPT / DISPATCH', E'Foundation bolts', E'Hot-dip galvanized coating\x3B thread protection\x3B nut runs freely after galvanizing', E'MA', E'Visual and coating thickness', E'100%', E'ALL', NULL, E'PO item 4 (GI)\x3B IS 2629 / IS 4759\x3B drawing sheet 01 note 2', E'F-01', E'F-01', E'P', E'V', NULL, E'["order", "po_item", "fab_lot", "galv_lot", "galvanizer", "galv_challan"]'::jsonb, E'GALV_LOT', 340
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'FB_DFT', E'Coating thickness', E'number', E'µm', NULL::numeric, NULL::numeric, NULL, NULL, E'ISO 1461 Table 2', NULL, E'piece', FALSE, 1),
  (E'THREAD_PROT', E'Thread protected', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 2),
  (E'NUT_RUNS', E'Nut runs freely', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'piece', FALSE, 3)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'6.3' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'6.4', 6, E'Fasteners and foundation bolts: coating and final check', E'RECEIPT / DISPATCH', E'All fasteners', E'Quantity by size and assembly', E'MI', E'Count', E'100%', E'ALL', NULL, E'PO Annexure I: structural fasteners 162 nos, mounting fasteners 86 nos (248 nos), foundation bolts 24 nos\x3B fastener schedules, sheets 02 and 06\x3B BOM', E'Packing list', NULL, E'P', E'V', NULL, E'["order", "po_item", "consignment", "invoice", "challan", "dcc_no"]'::jsonb, E'CONSIGNMENT', 350
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'COUNT', E'Count by size and assembly', E'number', E'nos', NULL::numeric, NULL::numeric, NULL, NULL, E'vs PO Annexure I and BOM', NULL, E'consignment', FALSE, 1)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'6.4' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'7.1', 7, E'Final inspection, marking, packing and dispatch', E'DISPATCH', E'Finished structures', E'Quantity, piece marks, visual condition vs BOM and packing list', E'CR', E'Visual and count', E'100%', E'ALL', NULL, E'BOM\x3B approved drawing. Material is not dispatched without the Dispatch Clearance Certificate issued by the Purchaser or Client (PO special terms)', E'Final inspection report (F-08)\x3B Dispatch Clearance Certificate / MDCC', E'F-08', E'P', E'H', E'HOLD: no invoice / e-way bill for the consignment until DCC_NO is uploaded', E'["order", "po_item", "consignment", "invoice", "challan", "dcc_no"]'::jsonb, E'CONSIGNMENT', 360
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'QTY_OK', E'Quantity by mark vs packing list', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 1),
  (E'MARKS_OK', E'Piece marks legible', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 2),
  (E'COND_OK', E'Visual condition (no white rust / damage)', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 3),
  (E'DCC_NO', E'Dispatch Clearance Certificate / MDCC no.', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', TRUE, 4)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'7.1' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'7.2', 7, E'Final inspection, marking, packing and dispatch', E'DISPATCH', E'Packing', E'Bundling by assembly, spacers to prevent white rust, fasteners in labelled bags by size\x3B each bundle marked with PO no., assembly, quantity, weight and lot', E'MA', E'Visual', E'100%', E'ALL', NULL, E'Purchase order\x3B good practice', E'Packing list', NULL, E'P', E'V', NULL, E'["order", "po_item", "consignment", "invoice", "challan", "dcc_no"]'::jsonb, E'CONSIGNMENT', 370
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'BUNDLES', E'Bundles', E'number', E'nos', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 1),
  (E'BUNDLE_MARK_OK', E'Bundle marking complete', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 2)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'7.2' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'7.3', 7, E'Final inspection, marking, packing and dispatch', E'DISPATCH', E'Weighment and billing quantity', E'Dispatch weight per consignment vs PO item quantities', E'MA', E'Weighbridge\x3B reconciliation of 4.4, 5.9 and PO quantities', E'Each consignment', E'EACH_CONSIGNMENT', 1, E'PO items: structures 11,605.82 kg, pipes 61 kg (50 NB) and 98 kg (25 NB), foundation bolts 46 kg, mounting fasteners 33 kg. Any variance from PO quantities is declared to the Purchaser before dispatch', E'Weighbridge slip\x3B reconciliation sheet', NULL, E'P', E'W', NULL, E'["order", "po_item", "consignment", "invoice", "challan", "dcc_no"]'::jsonb, E'CONSIGNMENT', 380
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'WB_SLIP', E'Weighbridge slip no.', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', TRUE, 1),
  (E'NET_WT', E'Net weight', E'number', E'kg', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 2),
  (E'PO_VAR_PCT', E'Variance vs PO item (computed)', E'number', E'%', NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 3)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'7.3' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'7.4', 7, E'Final inspection, marking, packing and dispatch', E'DISPATCH', E'Invoice and challan', E'PO no., item description, HSN, quantity, gross and net weight, site', E'MI', E'Review', E'Each consignment', E'EACH_CONSIGNMENT', 1, E'PO general terms (delivery challan and invoice requirements)', E'Invoice, challan', NULL, E'P', E'V', NULL, E'["order", "po_item", "consignment", "invoice", "challan", "dcc_no"]'::jsonb, E'CONSIGNMENT', 390
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'INV_NO', E'Invoice no.', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 1),
  (E'CHALLAN_NO', E'Challan no.', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 2),
  (E'EWAY_NO', E'E-way bill no.', E'text', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 3),
  (E'DOC_OK', E'PO no., HSN, weights and site on documents', E'pass_fail', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', FALSE, 4)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'7.4' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;

INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)
SELECT s.id, E'7.5', 7, E'Final inspection, marking, packing and dispatch', E'DISPATCH', E'Documentation', E'Complete QA dossier', E'MA', E'Review', E'Each consignment', E'EACH_CONSIGNMENT', 1, E'Mill TCs and NABL reports, galvanizing and lab reports, inspection reports (F-01 to F-08), calibration certificates, NCR log, packing list', E'QA dossier', NULL, E'P', E'V', NULL, E'["order", "po_item", "consignment", "invoice", "challan", "dcc_no"]'::jsonb, E'CONSIGNMENT', 400
FROM qap_param_sets s WHERE s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
ON CONFLICT DO NOTHING;

INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order
FROM (VALUES
  (E'DOSSIER', E'QA dossier generated by app for the consignment', E'file', NULL, NULL::numeric, NULL::numeric, NULL, NULL, NULL, NULL, E'consignment', TRUE, 1)
) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)
JOIN qap_param_lines l ON l.sl = E'7.5' JOIN qap_param_sets s ON s.id = l.set_id AND s.code = E'MSDSS-GI-STRUCTURES' AND s.order_id IS NULL
WHERE TRUE 
ON CONFLICT DO NOTHING;
