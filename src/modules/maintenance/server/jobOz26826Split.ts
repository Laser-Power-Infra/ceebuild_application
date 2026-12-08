// Badarpur DTR fencing – PO OZ26826-003 split (Puja's decisions 09-12-2026, after the read-only report run #21):
//  1. the old dispatch register rows of Cachar (MTOUTNO1273) and Rangia (MTOUTNO1270) are taken off OZ26826-003 (left unmatched);
//  2. OZ26826-003 back to the 100 supplied sets (PO line, order line, values, BOM totals); M1 / M2 flagged "Added later –
//     short supply (not yet supplied)";
//  3. the "Revision awaited" (33 sets) on OZ26826-003 is closed as rejected;
//  4. NEW order for the 33 sets against offer CEE-000542 @ Rs 25,500 / set, PO no. "PO AWAITED – ADV-33SETS", BOM CPL0000108
//     Rev 2 × 33 sets, its own "Revision awaited – fresh PO" (the fresh PO is applied to it);
//  5. the 33-set work moved (not copied) to the new order: pending stock-assign requests (never approved here) and the
//     received bars allocated by priority;
//  6. Satya's entry #10 (04-12-2026, Flat 75x6 × 1450 mm, 28 pcs) = OZ26826-003 short supply: 20 M1 + 8 M2 (split, then
//     mapped with the app's own "Map now").
// The 13 cutting jobs of 08-12-2026 (133 sets, no bar pulled) are only listed – re-plan them from the corrected BOMs.
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';

const PO = 'OZ26826-003';
const NEW_PO = 'PO AWAITED – ADV-33SETS';
const OFFER = 'CEE-000542';
const OLD_SETS = 133;
const KEEP_SETS = 100;
const NEW_SETS = 33;
const NEW_RATE = 25500;
const WRONG_CHALLANS = ['MTOUTNO1270', 'MTOUTNO1273'];
const ENTRY_ID = 10;
const SPLIT = { M1: 20, M2: 8 };
const SHORT = 'Added later – short supply (not yet supplied)';

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(String(v).replace(/[^0-9.\-]/g, '')) || 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export async function runOz26826Split(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const changes: Row[] = [];
  const add = (area: string, record: string, from: unknown, to: unknown) => changes.push({ area, record, from: String(from ?? '–').slice(0, 500), to: String(to ?? '–').slice(0, 500) });

  // ---------------------------------------------------------------- read
  const [o] = await q<Row>(`SELECT * FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') = 'OZ26826003'`);
  if (!o) throw new Error(`Order ${PO} not found.`);
  const orderId = Number(o.id);
  const already = await q<Row>(`SELECT id FROM orders WHERE po_number = $1`, NEW_PO);
  if (already.length) throw new Error(`The new order ${NEW_PO} already exists (#${already[0].id}) – this job has run.`);
  const poLines = await q<Row>(`SELECT * FROM order_po_lines WHERE order_id = $1 ORDER BY line_no`, orderId);
  const ordLines = await q<Row>(`SELECT * FROM order_lines WHERE order_id = $1 ORDER BY id`, orderId);
  const [upload] = await q<Row>(`SELECT * FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, orderId);
  if (!upload) throw new Error(`${PO} has no BOM.`);
  const pieces = await q<Row>(`SELECT * FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`, upload.id);
  const revs = await q<Row>(`SELECT * FROM order_awaited_revisions WHERE order_id = $1 AND status = 'AWAITED'`, orderId).catch(() => [] as Row[]);
  const lg = await q<Row>(`SELECT lg_row_id, challan_no, consignee, store, dispatch_date, pcs, kg_legacy, status, lg_order_id, order_id FROM lg_dispatch WHERE order_id = $1 AND challan_no = ANY($2::text[]) ORDER BY lg_row_id`, orderId, WRONG_CHALLANS);
  const approvals = await q<Row>(`SELECT id, type, status, summary, payload FROM approval_requests WHERE order_id = $1 AND type = 'STOCK_ASSIGN' AND status = 'PENDING' ORDER BY id`, orderId);
  const allocs = await q<Row>(`SELECT * FROM rm_lot_allocations WHERE order_id = $1 AND active ORDER BY id`, orderId).catch(() => [] as Row[]);
  const jobs = await q<Row>(`SELECT id, job_no, section_label, bar_length_mm, bars, bars_pulled, source_ref, cuts_per_bar, created_by_name, created_at FROM production_jobs WHERE order_id = $1 ORDER BY id`, orderId);
  const [entry] = await q<Row>(`SELECT * FROM production_entry WHERE entry_id = $1`, ENTRY_ID);
  const [docket] = await q<Row>(`SELECT id, docket_no_qtn_no FROM "docket-party-name" WHERE docket_no_qtn_no = $1`, OFFER).catch(() => [] as Row[]);

  const m1 = pieces.find((p) => String(p.mark_no).trim().toUpperCase() === 'M1');
  const m2 = pieces.find((p) => String(p.mark_no).trim().toUpperCase() === 'M2');
  const entryOk =
    !!entry && entry.map_status === 'MANUAL' && Number(entry.qty_made) === SPLIT.M1 + SPLIT.M2 && Number(entry.length_mm) === 1450 && /75X6/.test(String(entry.section_key ?? '').toUpperCase().replace(/[^0-9X]/g, '')); // stored as "75x6" (Satya's typed section)

  // ---------------------------------------------------------------- plan
  const poLine = poLines[0];
  const rate = poLine ? num(poLine.unit_rate) : 0;
  const keepValue = r2(rate * KEEP_SETS);
  const gstPct = o.gst_pct != null ? num(o.gst_pct) : 18;
  const keepContract = r2(keepValue * (1 + gstPct / 100));
  const newBasic = NEW_RATE * NEW_SETS;
  const newContract = r2(newBasic * (1 + gstPct / 100));
  for (const r of lg) add('Old dispatch register', `challan ${r.challan_no} (${r.consignee}) row ${r.lg_row_id}, ${num(r.kg_legacy)} kg`, `linked to ${PO}`, 'unmatched – PO to be updated (Cachar / Rangia)');
  if (poLine) add('PO line', `${PO} line ${poLine.line_no}`, `${num(poLine.qty)} sets = Rs ${num(poLine.line_value)}`, `${KEEP_SETS} sets @ Rs ${rate} = Rs ${keepValue}`);
  for (const l of ordLines) add('Order line', `${PO} #${l.id}`, `${l.qty} ${l.uom}`, `${KEEP_SETS} ${l.uom}`);
  add('Order value', PO, `basic ${num(o.basic_value)}, contract ${num(o.contract_value)}`, `basic ${keepValue}, contract ${keepContract} (GST ${gstPct} %)`);
  for (const p of pieces) {
    const sets = num(p.sets) || OLD_SETS;
    const short = ['M1', 'M2'].includes(String(p.mark_no).trim().toUpperCase());
    add('BOM CPL0000108 Rev 2', `${PO} mark ${p.mark_no}`, `${num(p.total_qty)} pcs (${sets} sets) ${num(p.total_wt_kg)} kg`, `${num(p.qty_per_set) * KEEP_SETS} pcs (${KEEP_SETS} sets) ${r3((num(p.total_wt_kg) * KEEP_SETS) / sets)} kg${short ? ` – ${SHORT}` : ''}`);
  }
  for (const r of revs) add('Revision awaited', `${PO} revision #${r.id} (${num(r.qty)} ${r.unit} @ ${num(r.rate)})`, 'AWAITED', `CANCELLED – rejected; 33 sets booked as new order ${NEW_PO}`);
  add('New order', NEW_PO, '–', `${NEW_SETS} sets @ Rs ${NEW_RATE} = Rs ${newBasic} + GST (contract ${newContract}); docket ${docket ? OFFER : `${String(o.docket_no ?? '')} (docket ${OFFER} not found)`}; follow-on of ${PO}`);
  add('New order BOM', `${NEW_PO}`, '–', `CPL0000108 Rev 2 × ${NEW_SETS} sets (${pieces.length} marks), same file`);
  add('New order – Revision awaited', NEW_PO, '–', `Order yet to come – fresh PO / MC to be applied here (offer ${OFFER} dt 03-12-2026 + rate mail 05-12-2026; Laser counter-offer Rs 22,500 FORD rejected)`);
  for (const a of approvals) add('Stock-assign request (still PENDING – Puja approves)', `#${a.id} ${a.summary}`, PO, NEW_PO);
  for (const a of allocs) add('Received bars allocated', `allocation #${a.id}: ${a.bars} bar(s), ${num(a.kg)} kg (receipt line #${a.lot_id})`, PO, NEW_PO);
  if (entryOk) {
    add('Entry #10 (Satya, 04-12-2026)', `Flat 75x6 × 1450 mm, cropping, 28 pcs`, 'To be mapped', `${PO} short supply: ${SPLIT.M1} pcs → M1, ${SPLIT.M2} pcs → M2 (entry split, then Map now)`);
  } else {
    add('Entry #10', entry ? `qty ${entry.qty_made}, ${entry.section_key} ${entry.length_mm} mm, ${entry.map_status}` : 'not found', 'NOT CHANGED', 'does not match Flat 75x6 × 1450 mm × 28 pcs, To be mapped – check');
  }
  for (const j of jobs)
    add('Cutting job (listed only – re-plan)', `${j.job_no} ${j.section_label} ${j.bar_length_mm} mm × ${j.bars} bars (${j.cuts_per_bar} cuts/bar, pulled ${j.bars_pulled}) – ${String(j.source_ref ?? '').slice(0, 80)}`, `made ${String(j.created_at).slice(0, 10)} by ${j.created_by_name} for ${OLD_SETS} sets`, 'not changed – re-plan from the corrected BOMs');

  const summary = [
    { item: ctx.apply ? 'APPLIED' : 'DRY RUN – nothing written', value: `${changes.length} change(s)` },
    { item: 'Dispatch register rows taken off OZ26826-003', value: lg.length },
    { item: 'OZ26826-003 sets', value: `${OLD_SETS} -> ${KEEP_SETS}` },
    { item: 'New order', value: `${NEW_PO}: ${NEW_SETS} sets @ Rs ${NEW_RATE}` },
    { item: 'Stock-assign requests moved (not approved)', value: approvals.length },
    { item: 'Received-bar allocations moved', value: allocs.length },
    { item: 'Entry #10 split + mapped', value: entryOk ? `${SPLIT.M1} M1 + ${SPLIT.M2} M2` : 'no – check' },
    { item: 'Cutting jobs to re-plan', value: jobs.length },
  ];
  if (!ctx.apply || !user) return { Summary: summary, Changes: changes };

  // ---------------------------------------------------------------- apply
  const by = user.name;
  const log = (tx: typeof prisma, table: string, id: number, field: string, from: unknown, to: unknown) =>
    tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: String(from ?? '').slice(0, 5000), newValue: String(to ?? '').slice(0, 5000), userId: user.id, userName: by } });
  let newOrderId = 0;
  await prisma.$transaction(
    async (tx) => {
      const t = tx as unknown as typeof prisma;
      // 1. wrong dispatch register rows
      for (const r of lg) {
        await tx.$executeRawUnsafe(`UPDATE lg_dispatch SET lg_order_id = NULL, order_id = NULL, status = 'PO_TO_BE_UPDATED' WHERE lg_row_id = $1`, r.lg_row_id);
        await log(t, 'lg_dispatch', Number(r.lg_row_id), 'order', `${PO} (lg_order ${r.lg_order_id})`, `unmatched – challan ${r.challan_no} ${r.consignee} belongs to OZ26826-001 / -002 (Puja 09-12-2026)`);
      }
      // 2. OZ26826-003 back to 100 sets
      if (poLine) {
        await tx.$executeRawUnsafe(`UPDATE order_po_lines SET qty = $2, line_value = $3 WHERE id = $1`, poLine.id, KEEP_SETS, keepValue);
        await log(t, 'order_po_lines', Number(poLine.id), 'qty / line_value', `${num(poLine.qty)} / ${num(poLine.line_value)}`, `${KEEP_SETS} / ${keepValue}`);
      }
      for (const l of ordLines) {
        await tx.$executeRawUnsafe(`UPDATE order_lines SET qty = $2 WHERE id = $1`, l.id, String(KEEP_SETS));
        await log(t, 'order_lines', Number(l.id), 'qty', l.qty, KEEP_SETS);
      }
      const note = `09-12-2026 (Puja): ${KEEP_SETS} sets only – the 33 sets of the amendment are the new order ${NEW_PO} (offer ${OFFER} @ Rs ${NEW_RATE}); M1 / M2 = short supply.`;
      await tx.$executeRawUnsafe(
        `UPDATE orders SET basic_value = $2::numeric, contract_value = $3::numeric, total_value = CASE WHEN total_value IS NULL THEN NULL ELSE $3::numeric END, gst_amount = CASE WHEN gst_amount IS NULL THEN NULL ELSE $3::numeric - $2::numeric END, remarks = concat_ws(' | ', nullif(remarks, ''), $4::text), updated_at = now() WHERE id = $1`,
        orderId, keepValue, keepContract, note,
      );
      await log(t, 'orders', orderId, 'basic_value / contract_value', `${num(o.basic_value)} / ${num(o.contract_value)}`, `${keepValue} / ${keepContract}`);
      for (const p of pieces) {
        const sets = num(p.sets) || OLD_SETS;
        const short = ['M1', 'M2'].includes(String(p.mark_no).trim().toUpperCase());
        const desc = short && !String(p.description ?? '').includes(SHORT) ? `${p.description ?? ''} – ${SHORT}` : p.description;
        await tx.$executeRawUnsafe(`UPDATE bom_pieces SET sets = $2, total_qty = $3, total_wt_kg = $4, description = $5 WHERE id = $1`, p.id, KEEP_SETS, num(p.qty_per_set) * KEEP_SETS, r3((num(p.total_wt_kg) * KEEP_SETS) / sets), desc);
        await log(t, 'bom_pieces', Number(p.id), 'sets / total_qty / total_wt_kg', `${sets} / ${num(p.total_qty)} / ${num(p.total_wt_kg)}`, `${KEEP_SETS} / ${num(p.qty_per_set) * KEEP_SETS}${short ? ` – ${SHORT}` : ''}`);
      }
      // 3. revision on OZ26826-003 rejected
      for (const r of revs) {
        await tx.$executeRawUnsafe(`UPDATE order_awaited_revisions SET status = 'CANCELLED', note = concat_ws(' | ', note, $2::text) WHERE id = $1`, r.id, `Rejected 09-12-2026 (Puja): the 33 sets are booked as new order ${NEW_PO}.`);
        await log(t, 'order_awaited_revisions', Number(r.id), 'status', 'AWAITED', 'CANCELLED – 33 sets booked as new order');
      }
      // 4. new order
      const docketId = docket ? Number(docket.id) : Number(o.docket_id);
      const [created] = await tx.$queryRawUnsafe<{ id: number }[]>(
        `INSERT INTO orders (docket_id, docket_no, po_number, po_date, client, remarks, contract_value, created_by_name, updated_at, po_source, customer_gstin, billing_address, delivery_address, end_client, state, project, scheme, contact_person, contact_email, contact_phone, basic_value, gst_pct, gst_amount, total_value, price_basis, freight, payment_terms, advance_pct, credit_days, delivery_schedule, ld_penalty, pbg_pct, sd_pct, warranty, inspection, test_certificates, galv_spec, bom_ref, drawing_ref, approval_letter_no, drawing_status)
         SELECT $2::int, $3::text, $4::text, DATE '2026-12-05', client, $5::text, $6::numeric, $7::text, now(), 'ADVANCE (offer ${OFFER})', customer_gstin, billing_address, delivery_address, end_client, state, project, scheme, contact_person, contact_email, contact_phone, $8::numeric, gst_pct, CASE WHEN gst_pct IS NULL THEN NULL ELSE $6::numeric - $8::numeric END, $6::numeric, price_basis, freight, payment_terms, advance_pct, credit_days, NULL, ld_penalty, pbg_pct, sd_pct, warranty, inspection, test_certificates, galv_spec, 'CPL0000108 Rev 2 (28-11-2026)', 'RDSS/ASSAM/22', approval_letter_no, drawing_status
         FROM orders WHERE id = $1 RETURNING id`,
        orderId, docketId, docket ? OFFER : o.docket_no, NEW_PO,
        `PO awaited – advance processing. Balance 33 sets of ${PO} (MC M926Y-101), booked 09-12-2026 against offer ${OFFER} dt 03-12-2026 + rate revision mail 05-12-2026 @ Rs ${NEW_RATE}/set; Laser counter-offer Rs 22,500 FORD (Dipjoy Saha, 07-12-2026) rejected 08-12-2026. Follow-on of ${PO}.`,
        newContract, by, newBasic,
      );
      newOrderId = Number(created.id);
      await log(t, 'orders', newOrderId, 'ALL_FIELDS', 'NONE (New Record)', `${NEW_PO}: ${NEW_SETS} sets @ ${NEW_RATE}, follow-on of ${PO} (#${orderId})`);
      if (poLine)
        await tx.$executeRawUnsafe(
          `INSERT INTO order_po_lines (order_id, line_no, description, hsn, unit, qty, unit_rate, line_value, qty_var_pct, quoted_item_id) VALUES ($1, 1, $2, $3, 'SETS', $4, $5, $6, NULL, $7)`,
          newOrderId, `${poLine.description} – balance 33 sets, offer ${OFFER} @ Rs ${NEW_RATE}/set`, poLine.hsn ?? null, NEW_SETS, NEW_RATE, newBasic, poLine.quoted_item_id ?? null,
        );
      for (const l of ordLines.slice(0, 1))
        await tx.$executeRawUnsafe(`INSERT INTO order_lines (order_id, source_item_id, item_name, our_item_name, uom, qty, price, weight_per_piece) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, newOrderId, l.source_item_id ?? null, `Goat proof security GI fencing for DTR (MCS040056, BOM CPL0000108 Rev 2, drg RDSS/ASSAM/22) – Badarpur balance 33 sets`, l.our_item_name ?? null, l.uom ?? 'SETS', String(NEW_SETS), String(NEW_RATE), l.weight_per_piece ?? null);
      const [nu] = await tx.$queryRawUnsafe<{ id: number }[]>(
        `INSERT INTO bom_uploads (order_id, file_name, s3_key, sheet_name, column_map, row_count, status, uploaded_by_name, source, created_at) SELECT $2::int, file_name, s3_key, sheet_name, column_map, row_count, status, $3::text, source, now() FROM bom_uploads WHERE id = $1 RETURNING id`,
        upload.id, newOrderId, by,
      );
      for (const p of pieces) {
        const sets = num(p.sets) || OLD_SETS;
        await tx.$executeRawUnsafe(
          `INSERT INTO bom_pieces (upload_id, order_id, row_no, mark_no, description, section, section_key, length_mm, qty_per_set, sets, total_qty, kg_per_m, total_wt_kg, raw, flag_mark_length, flag_blank_qty, flag_kgm, flag_fractional_sets, flag_section, supply_hold)
           SELECT $2::int, $3::int, row_no, mark_no, description, section, section_key, length_mm, qty_per_set, $4::numeric, $5::numeric, kg_per_m, $6::numeric, raw, flag_mark_length, flag_blank_qty, flag_kgm, flag_fractional_sets, flag_section, supply_hold FROM bom_pieces WHERE id = $1`,
          p.id, nu.id, newOrderId, NEW_SETS, num(p.qty_per_set) * NEW_SETS, r3((num(p.total_wt_kg) * NEW_SETS) / sets),
        );
      }
      await tx.$executeRawUnsafe(
        `INSERT INTO order_awaited_revisions (order_id, description, qty, unit, rate, basis, counter_offers, note, created_by_name) VALUES ($1, $2, $3, 'SETS', $4, $5, $6::jsonb, $7, $8)`,
        newOrderId, 'Goat Proof Security GI Fencing for DTR (MCS040056) – Badarpur balance 33 sets, BOM CPL0000108 Rev 2, approved drg RDSS/ASSAM/22', NEW_SETS, NEW_RATE,
        `Offer ${OFFER} dt 03-12-2026 + rate revision mail 05-12-2026 (Rs 39,600/set withdrawn)`,
        JSON.stringify([{ date: '2026-12-07', by: 'Dipjoy Saha (Laser Power & Infra Limited)', rate: 22500, basis: 'FORD', decision: 'REJECTED', decidedOn: '2026-12-08', note: 'Rate held at Rs 25,500/set' }]),
        `Order booked 09-12-2026 before Laser's fresh PO (MC M926Y-101 for 33 sets); apply the fresh PO here when it comes.`, by,
      );
      // 5. 33-set work moved to the new order (requests stay PENDING)
      for (const a of approvals) {
        await tx.$executeRawUnsafe(
          `UPDATE approval_requests SET order_id = $2::int, summary = replace(summary, $3::text, $4::text), reason = replace(coalesce(reason, ''), $3::text, $4::text), payload = jsonb_set(coalesce(payload::jsonb, '{}'::jsonb), '{poNumber}', to_jsonb($4::text)) WHERE id = $1 AND status = 'PENDING'`,
          a.id, newOrderId, PO, NEW_PO,
        );
        await log(t, 'approval_requests', Number(a.id), 'order', PO, `${NEW_PO} (still pending)`);
      }
      for (const a of allocs) {
        await tx.$executeRawUnsafe(`UPDATE rm_lot_allocations SET order_id = $2 WHERE id = $1`, a.id, newOrderId);
        await log(t, 'rm_lot_allocations', Number(a.id), 'order', PO, NEW_PO);
      }
      // 6a. entry #10 split 20 + 8 (same split group)
      if (entryOk) {
        const g = `SPLIT-E${ENTRY_ID}-0912`;
        await tx.$executeRawUnsafe(`UPDATE production_entry SET qty_made = $2, split_group = $3, order_id = $4, manual_mark_no = 'M1', remark = concat_ws(' | ', remark, $5::text) WHERE entry_id = $1`, ENTRY_ID, SPLIT.M1, g, orderId, `Split 09-12-2026 (Puja): ${SPLIT.M1} M1 + ${SPLIT.M2} M2, ${PO} short supply`);
        await tx.$executeRawUnsafe(
          `INSERT INTO production_entry (card_id, card_no, card_line_id, operation, machine_id, machine_code, qty_made, remark, unplanned, section_key, length_mm, entered_by, entered_by_id, entered_at, device, entry_date, shift, operator_name, labour_by, contractor_party_id, material_source, order_id, manual_mark_no, map_status, split_group)
           SELECT card_id, card_no, card_line_id, operation, machine_id, machine_code, $2::int, remark, unplanned, section_key, length_mm, entered_by, entered_by_id, entered_at, device, entry_date, shift, operator_name, labour_by, contractor_party_id, material_source, $3::int, 'M2', 'MANUAL', split_group FROM production_entry WHERE entry_id = $1`,
          ENTRY_ID, SPLIT.M2, orderId,
        );
        await log(t, 'production_entry', ENTRY_ID, 'qty_made (split)', SPLIT.M1 + SPLIT.M2, `${SPLIT.M1} (M1) + new entry ${SPLIT.M2} (M2)`);
      }
    },
    { timeout: 120_000, maxWait: 15_000 },
  );
  // 6b. map both parts with the app's own "Map now" (production booking on the PO / mark, flag cleared, logged).
  const notes: Row[] = [];
  if (entryOk && m1 && m2) {
    const { mapManualEntry } = await import('@/modules/production/server/dailyPlan');
    const [second] = await q<Row>(`SELECT entry_id FROM production_entry WHERE split_group = $1 AND entry_id <> $2 ORDER BY entry_id DESC LIMIT 1`, `SPLIT-E${ENTRY_ID}-0912`, ENTRY_ID);
    const au = { id: user.id, name: by, role: 'Admin' } as unknown as Parameters<typeof mapManualEntry>[1];
    for (const [id, piece, mark] of [[ENTRY_ID, m1, 'M1'], [Number(second?.entry_id), m2, 'M2']] as const) {
      try {
        const r = await mapManualEntry({ entryId: id, bomLineId: Number(piece.id) }, au);
        notes.push({ entry: id, mark, result: r.note });
      } catch (e) {
        notes.push({ entry: id, mark, result: `NOT mapped: ${(e as Error).message}` });
      }
    }
  }
  // 7. Part drawings of OZ26826-003 (Puja 09-12-2026: "provide the part drawings against M1 and M2"): the app's own
  // generation, annexure format – values not on the approved sheet print FOR APPROVAL with their source, never invented.
  let drawings = '';
  try {
    const { generateMissingPartDrawings } = await import('@/modules/drawingmap/server/autoDrawings');
    const au = { id: user.id, name: by, role: 'Admin' } as unknown as Parameters<typeof generateMissingPartDrawings>[1];
    const g = await generateMissingPartDrawings(orderId, au);
    drawings = g.note;
  } catch (e) {
    drawings = `NOT generated: ${(e as Error).message}`;
  }
  return { Summary: [...summary, { item: 'New order id', value: newOrderId }, { item: 'Part drawings (OZ26826-003, incl. M1 / M2)', value: drawings }], Changes: changes, 'Entry #10 mapping': notes };
}
