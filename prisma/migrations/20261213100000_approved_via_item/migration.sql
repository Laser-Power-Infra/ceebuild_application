-- Approved via (item) (Puja 08-12-2026): SBPDCL letter 2333 dt 28-07-2025 approves the GI fabrication ITEMS by Ceebuild's
-- item drawings / GTPs (CB/2025/...). The Lanarsy structure drawings (EPC-PD-2023-HT-xxx, PIL-RDSS ...) carry other drawing
-- nos. for the same items, so each row keeps its own drawing no. and shows the approval reference separately:
-- approved_via = the drawing no. of the approved item drawing whose sheet is the approval. Fallback link: the Drive copy of
-- the letter + GTPs (8 pages) in file_link, opened when the file store has no sheet. Additive and idempotent.

ALTER TABLE approved_drawings ADD COLUMN IF NOT EXISTS approved_via TEXT;

-- 1. The 20 SBPDCL structure drawings -> "GI Channel, Angle & Flat" CB/2025/CHN-ANG-FLT-24.
UPDATE approved_drawings d SET
  approved_via       = 'CB/2025/CHN-ANG-FLT-24',
  approval_letter_no = coalesce(nullif(d.approval_letter_no, ''), 'SBPDCL letter 2333'),
  approval_date      = coalesce(d.approval_date, DATE '2025-07-28'),
  file_link          = coalesce(nullif(d.file_link, ''), 'https://drive.google.com/file/d/1vODUsbWEbCrtiVNh1EcV_60w6JcREeF8/view'),
  remarks            = CASE WHEN coalesce(d.remarks, '') LIKE '%Lanarsy mail 21-11-2026%' THEN d.remarks
                            ELSE concat_ws(' | ', nullif(d.remarks, ''), 'Approved via item CB/2025/CHN-ANG-FLT-24 (SBPDCL letter 2333 + GTP); section substitutions accepted by Lanarsy mail 21-11-2026: FL 40x5 -> 45x5, ANG 65x65x6 -> 75x75x6') END,
  updated_at         = now()
WHERE d.approved_via IS NULL
  AND (
    regexp_replace(upper(d.drawing_no), '[^A-Z0-9]', '', 'g') IN (
      'EPCPD2023HT007', 'EPCPD2023HT007A', 'EPCPD2023HT008', 'EPCPD2023HT009', 'EPCPD2023HT010', 'EPCPD2023HT011',
      'EPCPD2023HT013', 'EPCPD2023HT014', 'EPCPD2023HT015', 'EPCPD2023HT022', 'EPCPD2023HT022A', 'EPCPD2023HT022C',
      'EPCPD2023HT023', 'EPCPD2023HT024', 'EPCPD2023HT025', 'EPCPD2023HT026', 'EPCPD2023HT027', 'EPCPD2023HT028',
      'EPCPD2023HT029')
    OR regexp_replace(upper(d.drawing_no), '[^A-Z0-9]', '', 'g') LIKE 'PILRDSS11KVLINE%PSC001'
  );

-- 2.-3. The item drawings themselves: letter 2333 + the Drive copy (letter + GTP pages).
UPDATE approved_drawings d SET
  approval_letter_no = coalesce(nullif(d.approval_letter_no, ''), 'SBPDCL letter 2333'),
  approval_date      = coalesce(d.approval_date, DATE '2025-07-28'),
  file_link          = coalesce(nullif(d.file_link, ''), 'https://drive.google.com/file/d/1vODUsbWEbCrtiVNh1EcV_60w6JcREeF8/view'),
  updated_at         = now()
WHERE regexp_replace(upper(d.drawing_no), '[^A-Z0-9]', '', 'g') IN ('CB2025CHNANGFLT24', 'CB2025STSET20X180024', 'CB2025GIPIPER40X3M24')
  AND (d.file_link IS NULL OR d.file_link = '' OR d.approval_letter_no IS NULL OR d.approval_date IS NULL);

-- 4. CCPL/EP/01 (earthing pipe) -> GI earthing pipe CB/2025/GI-PIP-ER-40x3M-24.
UPDATE approved_drawings d SET
  approved_via = 'CB/2025/GI-PIP-ER-40x3M-24',
  file_link    = coalesce(nullif(d.file_link, ''), 'https://drive.google.com/file/d/1vODUsbWEbCrtiVNh1EcV_60w6JcREeF8/view'),
  updated_at   = now()
WHERE d.approved_via IS NULL AND regexp_replace(upper(d.drawing_no), '[^A-Z0-9]', '', 'g') = 'CCPLEP01';

-- 5. Letter 375 items are not in the letter 2333 PDF: flagged, nothing linked.
UPDATE approved_drawings d SET
  remarks    = concat_ws(' | ', nullif(d.remarks, ''), 'File missing – letter 375 sheet awaited'),
  updated_at = now()
WHERE regexp_replace(upper(d.drawing_no), '[^A-Z0-9]', '', 'g') IN ('CCPLES01', 'CB2025COILER24')
  AND coalesce(d.remarks, '') NOT LIKE '%letter 375 sheet awaited%';
