-- Standard weight on every production entry (user 05-12-2026: "weight also be fixed and entries of production be
-- updated"; 05-12: weight recorded actual at incoming, averaged per section). Order-level entries = pcs x length x
-- section_master kg/m. Additive; take a DB backup first.
ALTER TABLE production_entry   ADD COLUMN IF NOT EXISTS kg numeric(14,3) NULL;
ALTER TABLE production_entries ADD COLUMN IF NOT EXISTS kg numeric(14,3) NULL;

-- Fill the existing entries (only rows without kg; nothing else changes).
-- Card entries: pcs x cut length x the order's actual average kg/m of the section (weighed at incoming), else the
-- card line's standard piece weight.
UPDATE production_entry e
   SET kg = round(e.qty_made * coalesce(
     l.cut_length_mm / 1000.0 * (SELECT sum(rl.wt_kg) / nullif(sum(rl.nos * rl.measured_length_mm / 1000.0), 0)
        FROM rm_receipt_lots rl JOIN rm_receipts r ON r.id = rl.receipt_id
       WHERE r.order_id = l.order_id AND upper(rl.section_key) = upper(c.section_key) AND rl.wt_kg IS NOT NULL AND rl.decision <> 'REJECTED'),
     l.unit_wt_kg), 3)
  FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id
 WHERE l.card_line_id = e.card_line_id AND e.kg IS NULL;

UPDATE production_entries p
   SET kg = round(p.pieces * p.length_mm / 1000.0 * s.kg_per_m, 3)
  FROM section_master s
 WHERE s.section_key = p.section_key AND p.kg IS NULL AND p.length_mm IS NOT NULL;
