// ORDER9_M1M2_0912 – PO OZ26826-003 (Badarpur / Assam DTR fencing, 100 sets) M1 / M2 short supply (Puja 09-12-2026:
// "M1/M2 galvanising OUT is not showing"). Scope = M1 and M2 ONLY; the other 13 marks are listed, never changed.
//  1. Drawing link: approved drawing RDSS/ASSAM/22 (Approved Drawing Library, latest revision) on the M1 / M2 BOM lines
//     (raw "Drawing", only where blank / different, edit_logs); a missing library row / sheet is reported, never made.
//  2. The pieces already cut: Satya's entry #10 (20 M1 + 8 M2) and every other Flat 75x6 × ~1450 cutting entry of
//     OZ26826-003 (any mark, card / BOM-mapped / unmapped) = M1 / M2 short-supply pieces; unmapped / other-order ones from
//     04-12-2026 are listed. Entry #10 and the entries booked to another mark / not on a card go onto M1 / M2 card lines
//     through the mapping path (as /production/daily/map); a found entry without M1 / M2 needs Puja's E<no>=M1 / M2.
//     No second cut: no new M1 / M2 cut is planned, the short-supply balance stays open (old 133-set job lines -> 0).
//  3. Bars: entry #10 on a card from store row #27 only when records (or row27=used) show it was cut from it – then the
//     row is consumed through the card (normal path); unproven = row untouched, "Satya to confirm". The other pieces on a
//     card from the Aanchal Flat 75x6 × 6100 lot of invoice AIL/P/26-27/1340 (material source set to it). Balance to the short
//     supply 225 M1 / 90 M2 (Puja 09-12-2026, all go to Unique today): fill=true or date=; M1=; M2= posts new cutting entries
//     (material: the 1340 lot, else store row #27 when proven, else "source to confirm" – flagged, never refused).
//  4. Punching (Puja: "do the punching entry against M1/M2 as applicable"): punching stage entries through the normal
//     entry path for the cut pieces on card lines whose route has punching, dated as each cutting entry, never more than
//     cut; M1 (Rangia record "without holes") notes "punching not required – passed (Puja 09-12-2026)". The pieces then sit
//     at the last stage = ready for galvanising OUT; hold point 4.1 released for them ("Puja's instruction 09-12-2026").
//     No challan – Puja makes it.
//  Refused while approval request #27 is pending. Undo = cards / new entries / punching entries / scrap rows / 4.1 release
//  deleted; moved entries, store row, BOM lines and job lines back from the run's copy. Pure helpers in
//  src/lib/orders/m1m2Short.ts (tests/m1m2Short.test.ts).
import type { Prisma } from '@prisma/client';
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { barFit, openShort, parseM1M2Input, piecesPerBar, rowEvidence, splitByLots } from '@/lib/orders/m1m2Short';

export const ORDER9_M1M2_LABEL =
  'OZ26826-003 (Assam DTR fencing, 100 sets) – M1 / M2 short supply only (Puja 09-12-2026): approved drawing RDSS/ASSAM/22 on M1 / M2; entry #10 (20 M1 + 8 M2) and the other Flat 75x6 × 1450 entries of OZ26826-003 brought onto M1 / M2 card lines (mapping path), no second cut; store row #27 consumed only if entry #10 is shown to be cut from it (else Satya to confirm); other pieces on the Aanchal 1340 6100 lot; punching entries for the cut pieces (M1: not required – passed) so they are ready for galvanising OUT; balance to 225 M1 / 90 M2 posted as cutting entries (fill=true, dated today); 4.1 released; Unique on the OUT galvaniser list checked. Box: fill=true; date=; M1=; M2=; row27=used/free; E<no>=M1/M2. Other 13 marks listed only. Refused while approval #27 is pending.';

const PO_KEY = 'OZ26826003';
const DRG = 'RDSS/ASSAM/22';
const MARKS = ['M1', 'M2'] as const;
const ROW = 27;
const APPROVAL = 27;
const E10 = 10;
const PIECE_MM = 1450;
/** Aanchal invoice AIL/P/26-27/1340 (received 04-12-2026): Flat 75x6 × 6100 bars. */
const LOT_MM = 6100;
/** Short supply recorded at the Rangia store (24-11-2026, R93 short-supply list, Puja 05-12-2026): 225 M1 + 90 M2. */
const SHORT_RECORDED: Record<string, number> = { M1: 225, M2: 90 };
/** Rangia record: M1 "without holes", M2 "with 4 holes" – M1's punching stage is passed, not punched (Puja 09-12-2026). */
const NO_HOLES = new Set(['M1']);
const PUNCH_NOTE = "Punching entry on Puja's instruction 09-12-2026";
const PASS_NOTE = 'punching not required – passed (Puja 09-12-2026)';
const NOTE = 'M1/M2 short supply – Puja 09-12-2026';
/** Remark start of the balance cutting entries this job posts (found again on a re-run: never posted twice). */
const BAL_MARK = 'Cutting – balance to the short supply';
const CUT_OPS = ['CROPPING', 'SHEARING'];
const HOLE_OPS = ['PUNCHING', 'DRILLING'];

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();
const key = (s: unknown) => up(s).replace(/[^A-Z0-9]/g, '');
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export async function runOrder9M1M2(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const today = istToday();
  const steps: Row[] = [];
  const add = (step: string, po: string, mark: string, drawing: string, storeRow: string, card: string, from: unknown, to: unknown, note = '') =>
    steps.push({ Step: step, 'PO no.': po, Mark: mark, 'Drawing no.': drawing, 'Store row': storeRow, 'Card no.': card, Old: String(from ?? '–').slice(0, 400), New: String(to ?? '–').slice(0, 400), Note: note });

  // ---------------------------------------------------------------- read
  const [o] = await q(`SELECT id, po_number, cancel_status, drawing_ref FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') = $1`, PO_KEY);
  if (!o) throw new Error('Order OZ26826-003 not found.');
  const orderId = Number(o.id);
  const PO = String(o.po_number);
  const uploads = await q(`SELECT id, file_name, status, created_at FROM bom_uploads WHERE order_id = $1 ORDER BY id`, orderId);
  if (!uploads.length) throw new Error(`${PO} has no BOM.`);
  const latest = uploads[uploads.length - 1];
  const pieces = await q(
    `SELECT id, upload_id, mark_no, description, section, section_key, length_mm, qty_per_set, sets, total_qty, kg_per_m, unit_wt_kg, supply_hold, supply_hold_reason, raw->>'Drawing' AS drawing FROM bom_pieces WHERE order_id = $1 ORDER BY upload_id, row_no, id`,
    orderId,
  );
  const latestPieces = pieces.filter((p) => Number(p.upload_id) === Number(latest.id));
  const isMM = (p: Row) => (MARKS as readonly string[]).includes(up(p.mark_no));
  const mmPieces = pieces.filter(isMM);
  const mmLatest = new Map(latestPieces.filter(isMM).map((p) => [up(p.mark_no), p]));

  // Approved Drawing Library: every row of RDSS/ASSAM/22 (any revision / status); the app's own approved-ref lookup.
  const lib = await q(`SELECT id, drawing_no, revision, status, approval_letter_no, approval_date, file_link FROM approved_drawings WHERE regexp_replace(upper(drawing_no), '[^A-Z0-9]', '', 'g') = $1 ORDER BY id`, key(DRG));
  const { approvedRefs } = await import('@/modules/drawingmap/server/approvedRefs');
  const { approvedByLetter, isApprovedForProduction } = await import('@/lib/drawingmap/approvedRef');
  const { drawingKey } = await import('@/lib/drawingmap/mapping');
  const ref = (await approvedRefs([DRG], orderId)).get(drawingKey(DRG)) ?? null;
  const libApproved = lib.filter((r) => r.status === 'APPROVED');
  const libRow = (ref?.revision ? libApproved.find((r) => String(r.revision) === String(ref.revision)) : null) ?? libApproved[libApproved.length - 1] ?? null;
  const drawingNo = libRow ? String(libRow.drawing_no) : DRG;
  const sheet = ref?.state === 'AVAILABLE' ? 'sheet uploaded' : approvedByLetter(ref) ? `no sheet – approved by letter ${ref?.letterNo ?? ''} ${ref?.letterDate ?? ''}`.trim() : ref?.state === 'AWAITING_FILE' ? 'no sheet, no approval letter' : 'not in the library';
  const releaseOk = isApprovedForProduction(ref);
  const feats = libRow ? await q(`SELECT mark_no, kind, count, positions, dia_mm, bend_angle, weld_type, note FROM drawing_features WHERE drawing_id = $1`, libRow.id) : [];

  const { markInfos } = await import('@/modules/production/server/jobs');
  const { stepsFromFeatures, splitMark } = await import('@/lib/planning/jobSteps');
  const infos = await markInfos(prisma, orderId, Number(latest.id));
  const infoOf = (p: Row) => infos.get(`${splitMark(String(p.mark_no), p.length_mm == null ? null : Number(p.length_mm), (p.drawing as string | null) ?? null).mark}|${p.length_mm}`) ?? null;
  const featRows = (mark: string) =>
    feats
      .filter((f) => up(f.mark_no) === mark)
      .map((f) => ({ kind: String(f.kind), count: f.count == null ? null : Number(f.count), positions: (f.positions as string | null) ?? null, diaMm: f.dia_mm == null ? null : Number(f.dia_mm), bendAngle: f.bend_angle == null ? null : Number(f.bend_angle), weldType: (f.weld_type as string | null) ?? null, note: (f.note as string | null) ?? null }));

  // Step 1 rows: every mark of the current BOM; change only M1 / M2.
  for (const p of latestPieces) {
    const mark = up(p.mark_no);
    if (!mark) continue;
    const mi = infoOf(p);
    const holdNow = mi?.hold ?? (mi ? 'no hold' : 'not on the current BOM read');
    if (!isMM(p)) {
      add('1 Drawing link (no change – not M1 / M2)', PO, mark, String(p.drawing ?? '–'), '', '', holdNow, 'not changed', 'Puja 09-12-2026: only M1 / M2');
      continue;
    }
    const after = stepsFromFeatures(String(p.section_key ?? ''), libApproved.length > 0, featRows(mark));
    add('1 Drawing link', PO, mark, drawingNo, '', '', `${p.drawing ?? 'blank'} – ${holdNow}`, `${drawingNo}${libRow ? ` Rev ${libRow.revision}` : ' (NOT in the library)'} – ${after.hold ?? 'no hold'}; route ${after.steps.map((s) => s.label).join(' -> ')}`, `Library: ${sheet}; card release ${releaseOk ? 'not held' : 'HELD (approved sheet / letter missing)'}`);
  }
  for (const p of mmPieces.filter((x) => Number(x.upload_id) !== Number(latest.id)))
    add('1 Drawing link (older BOM upload)', PO, up(p.mark_no), drawingNo, '', '', p.drawing ?? 'blank', drawingNo, `BOM upload #${p.upload_id} (not the current one #${latest.id})`);

  const input = parseM1M2Input(ctx.inputText ?? ctx.from ?? '', MARKS, today);
  const shortOf = (m: string) => input.short[m] ?? SHORT_RECORDED[m];
  const { orderRoute: oRoute, stageLabel: sLabel, CUT_STAGES: CUTS } = await import('@/lib/planning/prodStages');
  const { cutStep: cStep } = await import('@/lib/planning/jobSteps');
  type Op = Parameters<typeof oRoute>[1];

  // ---------------------------------------------------------------- the pieces already cut
  // Every cutting entry of Flat 75x6 × ~1450 mm: OZ26826-003's own (any mark, card / BOM-mapped / manual, any date) and
  // the unmapped / other orders' ones from 04-12-2026. Entry #10 (+ its split part) = the first 28 M1 / M2 pieces.
  const ents = await q(
    `SELECT e.entry_id, coalesce(e.entry_date, (e.entered_at + interval '330 minutes')::date)::text AS day, e.machine_id, e.machine_code, e.card_id, e.card_no, e.card_line_id, e.operation, e.qty_made, e.material_source, e.map_status,
            e.manual_mark_no, e.split_group, e.order_id, e.remark, e.mapped_bom_line_id, e.production_entries_id, coalesce(e.section_key, c.section_key) AS sk, coalesce(e.length_mm, cl.cut_length_mm, bp.length_mm) AS len,
            coalesce(cl.order_id, bp.order_id, e.order_id) AS oid, coalesce(cl.po_number, o.po_number) AS po, upper(btrim(coalesce(cl.mark_no, bp.mark_no, e.manual_mark_no, ''))) AS mark, c.plan_id
     FROM production_entry e LEFT JOIN production_card_line cl ON cl.card_line_id = e.card_line_id LEFT JOIN production_card c ON c.card_id = e.card_id
       LEFT JOIN bom_pieces bp ON bp.id = e.mapped_bom_line_id LEFT JOIN orders o ON o.id = coalesce(cl.order_id, bp.order_id, e.order_id)
     WHERE e.operation = ANY($2::text[]) AND (coalesce(cl.order_id, bp.order_id, e.order_id) = $1 OR coalesce(e.entry_date, e.entered_at::date) >= DATE '2026-12-04')
     ORDER BY e.entry_id`,
    orderId,
    CUT_OPS,
  );
  const isFlat75x6 = (s: unknown) => /^(FL|FLAT)?75X6$/.test(key(s));
  const cuts = ents.filter((e) => isFlat75x6(e.sk) && Math.abs(num(e.len) - PIECE_MM) <= 10);
  const isE10 = (e: Row) => Number(e.entry_id) === E10 || e.split_group === `SPLIT-E${E10}-0912`;
  const onMM = (e: Row) => Number(e.oid) === orderId && (MARKS as readonly string[]).includes(String(e.mark));
  type Kind = 'E10' | 'ON_CARD_MM' | 'MOVE' | 'OTHER_ORDER';
  const kindOf = (e: Row): Kind => {
    if (isE10(e)) return 'E10';
    if (onMM(e) && e.card_line_id) return 'ON_CARD_MM';
    if (Number(e.oid) === orderId || (!e.oid && e.map_status === 'MANUAL')) return 'MOVE';
    return 'OTHER_ORDER';
  };
  // Mark of each entry to bring onto M1 / M2: its own when M1 / M2, else Puja's input (E<no>=M1 / M2), never guessed.
  const markFor = (e: Row): string | null => ((MARKS as readonly string[]).includes(String(e.mark)) ? String(e.mark) : (input.entryMark[Number(e.entry_id)] ?? null));
  const e10 = cuts.filter((e) => kindOf(e) === 'E10');
  const e10All = await q(`SELECT entry_id, qty_made, map_status, manual_mark_no, card_line_id, remark, material_source FROM production_entry WHERE entry_id = $1 OR split_group = $2 ORDER BY entry_id`, E10, `SPLIT-E${E10}-0912`);
  const moves = cuts.filter((e) => kindOf(e) === 'MOVE');
  const already = cuts.filter((e) => kindOf(e) === 'ON_CARD_MM');
  const others = cuts.filter((e) => kindOf(e) === 'OTHER_ORDER');
  const needMark = moves.filter((e) => !markFor(e));
  const e10Problems: string[] = [];
  if (!e10All.length) e10Problems.push(`entry #${E10} not found`);
  else if (e10All.some((e) => !(MARKS as readonly string[]).includes(up(e.manual_mark_no)) && !e.card_line_id)) e10Problems.push(`entry #${E10} not split into M1 / M2 yet – apply OZ26826_SPLIT_0912 first`);
  const e10ToCard = e10.filter((e) => !onMM(e) || !e.card_line_id);

  // Aanchal Flat 75x6 × 6100 lot of invoice AIL/P/26-27/1340.
  const { USABLE_DECISIONS } = await import('@/modules/rm/columns');
  const lots = await q(
    `SELECT l.id, l.section_key, l.measured_length_mm, l.nos, l.decision, r.receipt_no, r.receipt_date::text AS rdate, r.invoice_no, r.supplier
     FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id WHERE regexp_replace(coalesce(r.invoice_no, ''), '[^0-9]', '', 'g') LIKE '%1340%' ORDER BY l.id`,
  );
  const lot = lots.find((l) => isFlat75x6(l.section_key) && Math.abs(num(l.measured_length_mm) - LOT_MM) <= 50 && (USABLE_DECISIONS as readonly string[]).includes(String(l.decision))) ?? null;
  const lotAlloc = lot ? await q(`SELECT order_id, bars, basis FROM rm_lot_allocations WHERE lot_id = $1 AND active`, lot.id).catch(() => [] as Row[]) : [];
  const lotBarMm = lot ? num(lot.measured_length_mm) : LOT_MM;
  // OZ26826-003's bars over ALL the Aanchal 1340 Flat 75x6 × 6100 lots (AANCHAL_1340_0912 spreads them, MANUAL
  // allocations) – the source of the balance pieces, split per lot by allocated bars × pieces per bar.
  const { ail1340Flat75x6Lots } = await import('./jobAil1340');
  const ailLots = await ail1340Flat75x6Lots().catch(() => []);
  const srcLots = ailLots.map((l) => ({ lotId: l.lotId, receiptNo: l.receiptNo, bars: l.allocations.filter((a) => a.orderId === orderId).reduce((s, a) => s + a.bars, 0) })).filter((l) => l.bars > 0);
  const srcBars = srcLots.reduce((s, l) => s + l.bars, 0);

  // Store row #27 – was it the bars of entry #10? Proof only from records (or Satya's / Puja's word in the input).
  const [row] = await q(`SELECT id, section, section_key, length_mm, qty, kind, location, note, active, reserved_indent_no, not_to_cut, for_piece_length_mm FROM rm_store_stock WHERE id = $1`, ROW);
  const [appr] = await q(`SELECT id, type, status, summary FROM approval_requests WHERE id = $1`, APPROVAL);
  const otherHolds = await q(`SELECT id, type, status FROM approval_requests WHERE ref_table = 'rm_store_stock' AND ref_id = $1 AND status IN ('PENDING', 'APPLYING') AND id <> $2`, ROW, APPROVAL);
  const scrapTexts = await q<{ t: string }>(`SELECT to_jsonb(s)::text AS t FROM scrap_entries s WHERE to_jsonb(s)->>'entry_id' = ANY($1::text[])`, e10All.map((e) => String(e.entry_id))).catch(() => [] as { t: string }[]);
  const rowLogs = await q<{ t: string }>(`SELECT concat_ws(' ', field_name, old_value, new_value) AS t FROM "edit-logs" WHERE table_name = 'rm_store_stock' AND record_id = $1 ORDER BY id`, ROW);
  const evidence = [
    ...rowEvidence([...e10All.flatMap((e) => [{ source: `entry #${e.entry_id} remark`, text: e.remark as string }, { source: `entry #${e.entry_id} material source`, text: e.material_source as string }]), ...scrapTexts.map((s) => ({ source: 'scrap row', text: s.t }))], ROW),
    ...rowLogs.filter((l) => /entry\s*#?\s*10(?!\d)/i.test(l.t)).map((l) => `store row #${ROW} log: "${l.t.slice(0, 120)}"`),
  ];
  const rowUsed: 'PROVEN' | 'FREE' | 'UNPROVEN' = input.row27 === 'USED' || evidence.length ? 'PROVEN' : input.row27 === 'FREE' ? 'FREE' : 'UNPROVEN';
  const { getPlanSettings } = await import('@/modules/settings/server');
  const ps = await getPlanSettings();
  const kerf = Number(ps.kerfMm ?? 3);
  const minOffcut = Number((ps as { minOffcutMm?: number }).minOffcutMm ?? 0);
  const rowMm = row ? Number(row.length_mm) : 6000;
  const ppbRow = piecesPerBar(rowMm, PIECE_MM, kerf);
  const ppbLot = piecesPerBar(lotBarMm, PIECE_MM, kerf);
  const fitRow = barFit(rowMm, PIECE_MM, 4, kerf);
  const fitLot = barFit(lotBarMm, PIECE_MM, 4, kerf);
  const { assignedIndentNo } = await import('@/lib/stores/stockReservation');
  const ind = assignedIndentNo(orderId);
  const rowProblems: string[] = [];
  if (!row) rowProblems.push(`store row #${ROW} not found`);
  else {
    if (!isFlat75x6(row.section_key) && !isFlat75x6(row.section)) rowProblems.push(`section is ${row.section} (${row.section_key}), not Flat 75x6`);
    if (Number(row.length_mm) !== 6000) rowProblems.push(`length ${row.length_mm} mm, not 6000`);
    if (!row.active || num(row.qty) <= 0) rowProblems.push('not active / no bars');
    if (row.reserved_indent_no && row.reserved_indent_no !== ind) rowProblems.push(`reserved to ${row.reserved_indent_no}`);
  }
  const apprPending = !!appr && ['PENDING', 'APPLYING'].includes(String(appr.status));

  // Pieces per mark: entry #10 + already on M1 / M2 cards + to bring over + new input pieces = done; flag above short.
  const sumBy = (rs: Row[], f: (e: Row) => string | null) => {
    const m = new Map<string, number>();
    for (const e of rs) {
      const k = f(e);
      if (k) m.set(k, (m.get(k) ?? 0) + num(e.qty_made));
    }
    return m;
  };
  const e10By = sumBy(e10All.map((e) => ({ ...e, mark: up(e.manual_mark_no) })), (e) => ((MARKS as readonly string[]).includes(String(e.mark)) ? String(e.mark) : null));
  const alreadyBy = sumBy(already, (e) => String(e.mark));
  const moveBy = sumBy(moves, markFor);
  const offCardBom = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(p.mark_no)) AS mark, coalesce(sum(pe.pieces), 0)::int AS pcs FROM production_entries pe JOIN bom_pieces p ON upper(btrim(p.mark_no)) = upper(btrim(pe.mark_no)) AND p.upload_id = $2 WHERE pe.order_id = $1 AND pe.operation = ANY($3::text[]) GROUP BY 1`, orderId, Number(latest.id), CUT_OPS).catch(() => [] as { mark: string; pcs: number }[]);
  // Balance to the short supply (Puja 09-12-2026: all 225 M1 + 90 M2 go to Unique today): the entries found count first;
  // fill=true posts exactly the balance (date = given, else today), or M1= / M2= as typed (flagged when not the balance).
  const foundBy = new Map(MARKS.map((m) => [m, (e10By.get(m) ?? 0) + (alreadyBy.get(m) ?? 0) + (moveBy.get(m) ?? 0)]));
  const balanceBy = new Map(MARKS.map((m) => [m, openShort(shortOf(m), foundBy.get(m)!)]));
  if (input.fill) {
    for (const m of MARKS) {
      if (input.pcs[m] !== undefined && input.pcs[m] !== balanceBy.get(m)) input.errors.push(`fill=true and ${m}=${input.pcs[m]} differ (balance ${balanceBy.get(m)}) – give one of them`);
      input.pcs[m] = balanceBy.get(m)!;
    }
    if (!input.date) input.date = today;
  }
  const flags: string[] = [];
  for (const m of MARKS) if (input.pcs[m] !== undefined && input.pcs[m] !== balanceBy.get(m)) flags.push(`${m}=${input.pcs[m]} is not the balance ${balanceBy.get(m)} (short ${shortOf(m)} − found ${foundBy.get(m)})`);
  const newPcs = MARKS.reduce((a, m) => a + (input.pcs[m] ?? 0), 0);
  // Material of the new pieces: the Aanchal 1340 6100 lot when on record, else store row #27 when proven, else to confirm.
  const newSource: 'LOT' | 'ROW27' | 'TO_CONFIRM' = srcLots.length || lot ? 'LOT' : rowUsed === 'PROVEN' ? 'ROW27' : 'TO_CONFIRM';
  if (newPcs && newSource !== 'LOT') flags.push(`new pieces: Aanchal 1340 Flat 75x6 × 6100 lot not on record – material ${newSource === 'ROW27' ? `store row #${ROW} (as entry #10)` : 'source to confirm (Satya)'}`);
  // Balance entries already posted by an earlier apply (run #59): never posted again (they count as found above) – only
  // their material is put right, split over the lots holding OZ26826-003's bars.
  const balanceEnts = await q(
    `SELECT e.entry_id, e.qty_made, e.remark, e.material_source, upper(btrim(l.mark_no)) AS mark FROM production_entry e JOIN production_card_line l ON l.card_line_id = e.card_line_id
     WHERE l.order_id = $1 AND upper(btrim(l.mark_no)) = ANY($2::text[]) AND e.operation = ANY($3::text[]) AND e.remark LIKE $4 ORDER BY e.entry_id`,
    orderId, [...MARKS], CUT_OPS, `${BAL_MARK}%`,
  );
  const lotPieces = srcLots.length ? srcLots : lot ? [{ lotId: Number(lot.id), receiptNo: String(lot.receipt_no), bars: lotAlloc.filter((a) => Number(a.order_id) === orderId).reduce((s, a) => s + num(a.bars), 0) || num(lot.nos) }] : [];
  const lotBars = lotPieces.reduce((s, l) => s + l.bars, 0);
  const balAll = balanceEnts.reduce((s, e) => s + num(e.qty_made), 0) + newPcs;
  if (balAll && lotPieces.length && Math.ceil(balAll / Math.max(1, ppbLot)) > lotBars) flags.push(`${balAll} balance pcs need ${Math.ceil(balAll / Math.max(1, ppbLot))} bar(s) of the 6100 lots, ${lotBars} allocated to ${PO} (${lotPieces.map((l) => `lot #${l.lotId} ${l.bars}`).join(', ')})`);
  const lotText = (parts: { lotId: number; pcs: number }[]) => (parts.length ? `Aanchal 1340 Flat 75x6 × ${LOT_MM} ${parts.map((p) => `lot #${p.lotId} ${p.pcs} pcs`).join(' + ')}` : 'Aanchal 1340 lots – no allocated bar left (source to confirm)');
  const balRemark = (material: string) => `${BAL_MARK}, ${material} – Puja's instruction 09-12-2026 (${NOTE})`;
  const plannedSplit = splitByLots(lotPieces, ppbLot, [...balanceEnts.map((e) => ({ id: Number(e.entry_id), pcs: num(e.qty_made) })), ...MARKS.map((m, i) => ({ id: -(i + 1), pcs: input.pcs[m] ?? 0 }))]);
  const lotRows: Row[] = [
    ...lotPieces.map((l) => ({ What: `lot #${l.lotId}`, Detail: `${(l as { receiptNo?: string }).receiptNo ?? ''}: ${l.bars} bar(s) allocated to ${PO} = ${l.bars * ppbLot} pcs` })),
    ...balanceEnts.map((e) => ({ What: `entry #${e.entry_id} (${e.mark}, ${e.qty_made} pcs, posted earlier)`, Detail: `${String(e.remark ?? '').slice(0, 120)} -> ${lotText(plannedSplit.byEntry.get(Number(e.entry_id)) ?? [])}` })),
    ...MARKS.filter((m) => (input.pcs[m] ?? 0) > 0).map((m) => ({ What: `new entry ${m} (${input.pcs[m]} pcs)`, Detail: lotText(plannedSplit.byEntry.get(-(MARKS.indexOf(m) + 1)) ?? []) })),
    ...(plannedSplit.over ? [{ What: 'Beyond the allocated bars', Detail: `${plannedSplit.over} pcs – flag` }] : []),
  ];
  // Galvaniser Unique on the OUT challan list (GALVANISING rate contract in force; Admin may also pick "other").
  const { galvaniserOptions } = await import('@/modules/vendor/server/galvOptions');
  const gUser = await galvaniserOptions('Office').catch(() => []);
  const gAdmin = await galvaniserOptions('Admin').catch(() => []);
  const uniq = (l: { name: string }[]) => l.filter((x) => /UNIQUE/i.test(x.name));
  const unique = uniq(gUser).length
    ? `selectable by everyone: ${uniq(gUser).map((x) => `${x.name}${(x as { contract?: string | null }).contract ? ` · ${(x as { contract?: string | null }).contract}` : ''}`).join(', ')}`
    : uniq(gAdmin).length
      ? `NO GALVANISING rate contract in force – only Admin can pick ${uniq(gAdmin).map((x) => x.name).join(', ')} as "other – no GI contract"`
      : 'NOT in the galvaniser list (no galvaniser / job-worker vendor named Unique) – add Unique in the vendor master with its GI rate contract';
  if (!/^selectable/.test(unique)) flags.push(`Galvaniser Unique: ${unique}`);
  const doneBy = new Map(MARKS.map((m) => [m, (e10By.get(m) ?? 0) + (alreadyBy.get(m) ?? 0) + (moveBy.get(m) ?? 0) + (input.pcs[m] ?? 0)]));
  const overShort = MARKS.filter((m) => doneBy.get(m)! > shortOf(m));

  const entryRow = (e: Row, action: string) => ({
    'Entry no.': e.entry_id, Date: e.day, Machine: e.machine_code ?? e.machine_id, 'Card no.': e.card_no ?? '–', 'PO no. as booked': e.po ?? '(unmapped)', 'Mark as booked': e.mark || '–', Pcs: e.qty_made,
    'Section / length': `${e.sk ?? '–'} × ${e.len ?? '–'}`, Operation: e.operation, 'Material source': e.material_source ?? '–', Status: e.map_status ?? (e.card_line_id ? 'CARD' : '–'), Action: action,
  });
  const found: Row[] = [
    ...e10All.map((e) => ({ ...entryRow({ ...e, ...(cuts.find((c) => Number(c.entry_id) === Number(e.entry_id)) ?? {}) }, e.card_line_id ? 'entry #10 – already on a card line' : `entry #10 – onto the M1 / M2 card (store row #${ROW}: ${rowUsed === 'PROVEN' ? 'used – consumed' : rowUsed === 'FREE' ? 'not used' : 'Satya to confirm'})`) })),
    ...already.map((e) => entryRow(e, 'already on M1 / M2 – counted once, not moved')),
    ...moves.map((e) => entryRow(e, markFor(e) ? `onto ${PO} ${markFor(e)} (mapping path)${lot ? ', material source = Aanchal 1340 lot' : ''}` : `MARK NEEDED – give E${e.entry_id}=M1 or E${e.entry_id}=M2`)),
    ...others.map((e) => entryRow(e, 'other order – listed only, not moved')),
  ];

  // ---------------------------------------------------------------- route (no punching), old plan lines
  const jobLines = await q(
    `SELECT l.id, l.mark_no, l.pieces_planned, l.hold_reason, j.job_no, coalesce((SELECT sum(b.pieces_cut) FROM production_job_bookings b WHERE b.job_line_id = l.id), 0)::int AS cut
     FROM production_job_lines l JOIN production_jobs j ON j.id = l.job_id WHERE j.order_id = $1 ORDER BY l.id`,
    orderId,
  );
  const cardLines = await q(
    `SELECT l.card_line_id, l.card_id, l.card_no, l.mark_no, l.planned_pcs, l.route_hold, l.process_route, p.plan_no, p.status,
       (SELECT coalesce(jsonb_object_agg(x.operation, x.qty), '{}'::jsonb) FROM (SELECT e.operation, sum(e.qty_made)::int AS qty FROM production_entry e WHERE e.card_line_id = l.card_line_id GROUP BY 1) x) AS made
     FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id WHERE l.order_id = $1 ORDER BY l.card_line_id`,
    orderId,
  );
  // The mark's route stays as it is (Puja: "do the punching entry against M1/M2 as applicable"): edited route > route on
  // the mark's card lines > approved-drawing steps (after the link) > cutting only – same precedence as a generated card.
  const overrides = await q(`SELECT id, mark_no, route FROM mark_route_override WHERE order_id = $1 AND upper(btrim(mark_no)) = ANY($2::text[])`, orderId, [...MARKS]);
  const routeOf = (v: unknown) => (Array.isArray(v) ? (v as { op: string }[]).map((r) => r.op) : []);
  const e10Op = e10All.length ? String((await q(`SELECT operation FROM production_entry WHERE entry_id = $1`, E10))[0]?.operation ?? '') : '';
  if (e10All.length && !CUTS.includes(e10Op)) e10Problems.push(`entry #${E10} is ${e10Op || 'no operation'}, not a cutting entry`);
  const baseOps = new Map<string, { ops: string[]; from: string }>();
  for (const m of MARKS) {
    const p = mmLatest.get(m);
    const ov = overrides.find((x) => up(x.mark_no) === m);
    const lines = cardLines.filter((l) => up(l.mark_no) === m);
    const drg = p ? stepsFromFeatures(String(p.section_key ?? ''), libApproved.length > 0, featRows(m)) : null;
    const b = ov
      ? { ops: (ov.route as string[]).filter((x) => !CUTS.includes(x)), from: 'edited route' }
      : lines.length
        ? { ops: routeOf(lines[lines.length - 1].process_route).filter((x) => !CUTS.includes(x)), from: `card ${lines[lines.length - 1].card_no}` }
        : drg && !drg.hold
          ? { ops: [...new Set(drg.steps.map((s) => s.op as string))].filter((x) => !CUTS.includes(x)), from: 'approved drawing' }
          : { ops: [], from: `cutting only${drg?.hold ? ` (${drg.hold})` : ''}` };
    baseOps.set(m, b);
  }
  const routeFor = (m: string, cutOp: string) => oRoute([cutOp, ...(baseOps.get(m)?.ops ?? [])], cutOp as Op).map((op) => ({ op, label: sLabel(op) }));
  const partDrgNote = 'M1 / M2 part drawing CB/CEE-000538/PD sheet 3 shows standard IS end holes "FOR APPROVAL" – drawing NOT changed; flag for Puja / Satya (confirm holes or revise the part drawing). M1 punching stage = "passed" (Rangia record: M1 without holes).';
  const machines = await prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, operation: true } });
  const { sectionMachineMap } = await import('@/modules/production/server/sectionMachines');
  const { mappedMachine } = await import('@/lib/factory/machineTypeBoard');
  const { defaultMachine } = await import('@/lib/planning/dailyPlan');
  const secMap = await sectionMachineMap();
  const routeCut = CUTS.includes(e10Op) ? e10Op : cStep(String(mmLatest.get('M1')?.section_key ?? 'FL75X6')).op;
  const holeMachine = (sk: string, op: string) => mappedMachine(sk, op, secMap, machines) ?? defaultMachine(op as Op, machines);
  // Punching to post per cutting entry (dry run = the plan; apply posts it after the entries are on the card lines).
  const cardOps = await q(`SELECT o.card_id, o.operation, o.machine_id, o.machine_code FROM card_operation o JOIN production_card_line l ON l.card_id = o.card_id WHERE l.order_id = $1 AND upper(btrim(l.mark_no)) = ANY($2::text[])`, orderId, [...MARKS]);
  const punchPlan: Row[] = [];
  const planPunch = (e: Row, mark: string, card: string, route: string[], punched: number, machine: string | null, closed: boolean) => {
    const holes = route.filter((x) => HOLE_OPS.includes(x));
    const cut = num(e.qty_made);
    for (const op of holes)
      punchPlan.push({
        'Entry no.': e.entry_id, Date: e.day, Mark: mark, 'Card no.': card, 'Cutting pcs': cut, Stage: sLabel(op), 'Already entered': punched, 'Pcs to post': closed ? 0 : Math.max(0, cut - punched),
        Machine: machine ?? 'NO MACHINE – flag (section → machine map / machine master)', Note: closed ? 'card plan CLOSED – cannot post, flag' : NO_HOLES.has(mark) ? PASS_NOTE : PUNCH_NOTE,
      });
    if (!holes.length) punchPlan.push({ 'Entry no.': e.entry_id, Date: e.day, Mark: mark, 'Card no.': card, 'Cutting pcs': cut, Stage: '–', 'Already entered': 0, 'Pcs to post': 0, Machine: '–', Note: 'route has no punching – cutting is the last stage' });
  };
  const skAll = String(mmLatest.get('M1')?.section_key ?? 'FL75X6');
  for (const e of e10All.filter((x) => !x.card_line_id)) {
    const m = up(e.manual_mark_no);
    const r = routeFor(m, e10Op || routeCut).map((x) => x.op);
    planPunch({ ...e, day: e10[0]?.day ?? '–' }, m, '(new card – entry #10)', r, 0, r.find((x) => HOLE_OPS.includes(x)) ? (holeMachine(skAll, r.find((x) => HOLE_OPS.includes(x))!)?.code ?? null) : null, false);
  }
  for (const e of moves) {
    const m = markFor(e) ?? '?';
    const r = routeFor(m, String(e.operation)).map((x) => x.op);
    planPunch(e, m, '(new card – Aanchal 1340)', r, 0, r.find((x) => HOLE_OPS.includes(x)) ? (holeMachine(skAll, r.find((x) => HOLE_OPS.includes(x))!)?.code ?? null) : null, false);
  }
  for (const e of [...already, ...e10All.filter((x) => x.card_line_id).map((x) => cuts.find((c) => Number(c.entry_id) === Number(x.entry_id)) ?? null).filter((x): x is Row => !!x)]) {
    const l = cardLines.find((c) => Number(c.card_line_id) === Number(e.card_line_id));
    if (!l) continue;
    const r = routeOf(l.process_route);
    const op = r.find((x) => HOLE_OPS.includes(x));
    const co = op ? cardOps.find((c) => Number(c.card_id) === Number(l.card_id) && c.operation === op) : null;
    planPunch(e, String(e.mark), String(l.card_no), r, op ? num((l.made as Record<string, number> | null)?.[op]) : 0, (co?.machine_code as string | null) ?? null, l.status === 'CLOSED');
  }
  for (const m of MARKS) if ((input.pcs[m] ?? 0) > 0) planPunch({ entry_id: '(new entry)', day: input.date, qty_made: input.pcs[m] }, m, '(new card – Aanchal 1340)', routeFor(m, routeCut).map((x) => x.op), 0, holeMachine(skAll, 'PUNCHING')?.code ?? null, false);
  const punchBy = new Map<string, number>();
  for (const p of punchPlan) punchBy.set(String(p.Mark), (punchBy.get(String(p.Mark)) ?? 0) + num(p['Pcs to post']));
  for (const m of MARKS) add('2 Route', PO, m, drawingNo, '', '–', `${baseOps.get(m)!.from}`, routeFor(m, CUTS.includes(e10Op) ? e10Op : cStep(String(mmLatest.get(m)?.section_key ?? 'FL75X6')).op).map((r) => r.label).join(' -> '), NO_HOLES.has(m) ? `punching stage: ${PASS_NOTE}` : 'punching entered for the cut pieces');
  add('2 Part drawing (flag only)', PO, 'M1 / M2', 'CB/CEE-000538/PD sheet 3', '', '', 'standard IS end holes – FOR APPROVAL', 'not changed', partDrgNote);
  for (const l of jobLines.filter((x) => (MARKS as readonly string[]).includes(up(x.mark_no))))
    add('3 Old 133-set cutting job', PO, up(l.mark_no), drawingNo, '', String(l.job_no), `${l.pieces_planned} pcs planned (cut ${l.cut})`, num(l.cut) > 0 ? 'kept (pieces cut on it)' : num(l.pieces_planned) > 0 ? '0 pcs – no new M1 / M2 cut is planned; the short-supply balance stays open' : 'already 0');
  for (const p of latestPieces.filter((x) => up(x.mark_no) && !isMM(x))) {
    const mark = up(p.mark_no);
    const old = jobLines.filter((l) => up(l.mark_no) === mark).reduce((a, l) => a + num(l.pieces_planned), 0);
    add('3 Other marks (information only – not changed)', PO, mark, String(p.drawing ?? '–'), '', '', `cutting jobs ${old} pcs (133-set plan)`, `BOM ${num(p.total_qty)} pcs (100 sets)`, 'Puja 09-12-2026: only M1 / M2');
  }

  // ---------------------------------------------------------------- per mark before -> after
  const { orderMarkStages } = await import('@/modules/production/server/dailyPlan');
  const stGalv = await orderMarkStages(orderId, { forGalv: true }).catch(() => []);
  const { getFabReleases } = await import('@/modules/qa/server/phase2');
  const fab = await getFabReleases(orderId).catch(() => null);
  const galvOut = await q<{ mark: string; out: number }>(`SELECT upper(btrim(l.mark_no)) AS mark, coalesce(sum(l.pieces), 0)::int AS out FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id WHERE c.order_id = $1 AND c.direction = 'OUT' GROUP BY 1`, orderId);
  const galvRows: Row[] = [];
  for (const m of MARKS) {
    const p = mmLatest.get(m);
    const g = stGalv.find((x) => up(x.markNo) === m);
    const lines = cardLines.filter((l) => up(l.mark_no) === m);
    const out = galvOut.find((x) => x.mark === m)?.out ?? 0;
    const reasons: string[] = [];
    if (o.cancel_status) reasons.push(`order closed (${o.cancel_status})`);
    if (!p) reasons.push(`not on the current BOM upload #${latest.id}`);
    if (p?.supply_hold) reasons.push(`BOM line on supply hold: ${p.supply_hold_reason ?? ''}`);
    if (!lines.length) reasons.push('no production card line for the mark (the OUT list takes only marks on a card)');
    if (lines.some((l) => routeOf(l.process_route).some((x) => HOLE_OPS.includes(x)))) reasons.push('card route has punching – cut pieces wait at punching');
    if (e10By.get(m)) reasons.push(`${e10By.get(m)} pcs of entry #10 booked to the BOM mark, not on a card line`);
    if (moveBy.get(m)) reasons.push(`${moveBy.get(m)} pcs booked to another mark / unmapped`);
    const rel = fab?.byMark.find((b) => b.markNo === m);
    if (fab?.hasQap && fab.hasCheckpoint && !fab.orderReleased) reasons.push(`hold point 4.1: released ${rel?.released ?? 0}, sent ${rel?.sent ?? 0}`);
    const last = g?.stages[g.stages.length - 1];
    galvRows.push({
      'PO no.': PO,
      Mark: m,
      'Short supply': shortOf(m),
      'Pcs per stage before': g ? g.stages.map((s) => `${s.label} ${s.doneNos}`).join(', ') : 'no card line',
      'Ready for OUT before': Math.max(0, (last?.doneNos ?? 0) - out),
      'Pcs cut after (entry #10 + already + brought over + new)': `${e10By.get(m) ?? 0} + ${alreadyBy.get(m) ?? 0} + ${moveBy.get(m) ?? 0} + ${input.pcs[m] ?? 0} = ${doneBy.get(m)}`,
      'Pcs per stage after': routeFor(m, routeCut).map((r) => `${r.label} ${doneBy.get(m)}`).join(', ') + ' (last stage done)',
      'Ready for OUT after': Math.max(0, doneBy.get(m)! - out),
      'Short-supply balance (stays open)': openShort(shortOf(m), doneBy.get(m)!),
      'Already OUT': out,
      'Why not on the OUT list (before)': reasons.join('; ') || '–',
      Flag: doneBy.get(m)! > shortOf(m) ? `DONE ${doneBy.get(m)} > SHORT SUPPLY ${shortOf(m)}` : '',
    });
  }
  const offBom = offCardBom.filter((r) => (MARKS as readonly string[]).includes(r.mark));

  const inputs: Row[] = [
    { Input: 'Box text', Value: ctx.inputText ?? ctx.from ?? '(empty)' },
    { Input: 'Store row #27 used by entry #10 (row27=used / free)', Value: input.row27 ?? 'not given' },
    ...needMark.map((e) => ({ Input: `Mark of entry #${e.entry_id} (${e.qty_made} pcs, booked ${e.mark || 'unmapped'})`, Value: `MISSING – E${e.entry_id}=M1 or E${e.entry_id}=M2` })),
    ...MARKS.map((m) => ({ Input: `${m} balance to post`, Value: `short ${shortOf(m)} − found ${foundBy.get(m)} (entry #10 ${e10By.get(m) ?? 0} + on M1 / M2 ${alreadyBy.get(m) ?? 0} + brought over ${moveBy.get(m) ?? 0}) = ${balanceBy.get(m)}; to post: ${input.pcs[m] ?? 'not given'}` })),
    { Input: 'New cutting entries', Value: newPcs ? `${input.date}: ${MARKS.map((m) => `${m} ${input.pcs[m] ?? 0}`).join(', ')} – material ${newSource === 'LOT' ? `Aanchal 1340 lot #${lot!.id}` : newSource === 'ROW27' ? `store row #${ROW}` : 'source to confirm'}` : `none – give fill=true (posts ${MARKS.map((m) => `${m} ${balanceBy.get(m)}`).join(', ')} dated ${input.date ?? today}) or date=${today}; ${MARKS.map((m) => `${m}=${balanceBy.get(m)}`).join('; ')}` },
    { Input: 'Aanchal 1340 lots (OZ26826-003 bars)', Value: lotPieces.length ? lotPieces.map((l) => `lot #${l.lotId} ${l.bars} bar(s)`).join(', ') + ` = ${lotBars} bars = ${lotBars * ppbLot} pcs` : 'not on record (flag – entries not refused)' },
    ...MARKS.map((m) => ({ Input: `${m} short-supply qty`, Value: input.short[m] ?? `${SHORT_RECORDED[m]} (Puja 09-12-2026)` })),
    { Input: 'Flags', Value: flags.join('; ') || 'none' },
    { Input: 'Errors', Value: input.errors.join('; ') || 'none' },
    { Input: 'How to give them', Value: `Admin › Maintenance, box next to ORDER9_M1M2_0912, e.g. "fill=true" (balance dated today) or "date=${today}; M1=…; M2=…", plus "row27=used / free", "E123=M2" for a found entry without a mark (optional shift=A; operator=Name; labour=inhouse; M1short / M2short)` },
  ];

  const summary: Row[] = [
    { item: ctx.apply ? 'APPLIED' : 'DRY RUN – nothing written', value: `${PO} (order #${orderId}), current BOM upload #${latest.id}` },
    { item: 'Approved drawing RDSS/ASSAM/22', value: libRow ? `${drawingNo} Rev ${libRow.revision} (library row #${libRow.id}) – ${sheet}` : `NOT in the Approved Drawing Library (${lib.length} row(s) of any status) – the hold will not clear` },
    { item: 'Card release check (approved sheet / letter)', value: releaseOk ? 'passes' : 'HELD – upload the approved sheet or record the approval letter' },
    { item: `Entry #${E10}`, value: e10Problems.length ? `PROBLEM: ${e10Problems.join('; ')}` : `${MARKS.map((m) => `${m} ${e10By.get(m) ?? 0}`).join(' + ')} pcs (${e10Op || '–'}) – ${e10ToCard.length ? 'goes onto an M1 / M2 card line (mapping path)' : 'already on a card line'}` },
    { item: `Store row #${ROW}`, value: `${row ? `${row.section} ${row.length_mm} × ${row.qty}, reserved ${row.reserved_indent_no ?? 'none'}` : 'not found'} – ${rowUsed === 'PROVEN' ? `USED by entry #10 (${input.row27 === 'USED' ? 'Satya / Puja input' : evidence.join('; ')}): consumed through the card (${Math.ceil(MARKS.reduce((a, m) => a + (e10By.get(m) ?? 0), 0) / Math.max(1, ppbRow))} bar(s)); left per bar ${fitRow.leftMm} mm ${fitRow.leftMm >= minOffcut && minOffcut > 0 ? '= offcut' : '= scrap (per the scrap rule)'}` : rowUsed === 'FREE' ? 'NOT used by entry #10 (input) – left as it is' : 'NOT PROVEN that entry #10 was cut from it (28 pcs = 7 bars × 4, "assigned 75x6 off-cut bars") – row left as it is; Satya to confirm (row27=used / free)'}${rowProblems.length ? `; PROBLEM: ${rowProblems.join('; ')}` : ''}` },
    { item: 'Bar fit', value: `6000: 4 × ${PIECE_MM} + 4 × ${kerf} = ${fitRow.usedMm} (${fitRow.fits ? 'fits' : 'NO'}); ${lotBarMm}: ${fitLot.usedMm} (${fitLot.fits ? 'fits' : 'NO'}), left ${fitLot.leftMm} mm` },
    { item: `Approval #${APPROVAL}`, value: appr ? `${appr.status}${apprPending ? ' – APPLY REFUSED until rejected' : ''}` : 'not found' },
    { item: 'Aanchal 1340 Flat 75x6 × 6100 lots', value: lotPieces.length ? `OZ26826-003 bars: ${lotPieces.map((l) => `lot #${l.lotId} ${l.bars}`).join(', ')} = ${lotBars} bars (${lotBars * ppbLot} pcs at ${ppbLot} per bar); balance pcs ${balAll} (posted earlier ${balAll - newPcs}, new ${newPcs})` : 'not on record – new pieces flagged "source to confirm"' },
    ...MARKS.map((m) => ({ item: `${m} to reach the short supply`, value: `${shortOf(m)} − found ${foundBy.get(m)} = balance ${balanceBy.get(m)}; new entry ${input.pcs[m] ?? 0} pcs${input.date ? ` dated ${input.date}` : ''}` })),
    { item: 'Galvaniser Unique (OUT challan list)', value: unique },
    { item: 'Flags', value: flags.join('; ') || 'none' },
    { item: 'Entries found (Flat 75x6 × ~1450)', value: `entry #10: ${e10All.length}, already on M1 / M2: ${already.length}, to bring onto M1 / M2: ${moves.length}${needMark.length ? ` (${needMark.length} need the mark)` : ''}, other orders (listed only): ${others.length}` },
    ...MARKS.map((m) => ({ item: `${m} pieces`, value: `short supply ${shortOf(m)}; done after ${doneBy.get(m)}; balance open ${openShort(shortOf(m), doneBy.get(m)!)}${doneBy.get(m)! > shortOf(m) ? ' – FLAG: above the short supply' : ''}` })),
    { item: 'M1 / M2 route', value: MARKS.map((m) => `${m}: ${routeFor(m, routeCut).map((r) => r.label).join(' > ')} (${baseOps.get(m)!.from}); punching to post ${punchBy.get(m) ?? 0} pcs${NO_HOLES.has(m) ? ` – ${PASS_NOTE}` : ''}`).join('; ') },
    { item: 'Part drawing – flag', value: partDrgNote },
    { item: 'Off-card production rows (BOM marks)', value: offBom.map((r) => `${r.mark} ${r.pcs}`).join(', ') || 'none' },
  ];
  const report = (extra: Row[] = []): JobReport => ({ Summary: [...summary, ...extra], 'Old vs new': steps, 'Entries found': found, Punching: punchPlan, 'Material by lot': lotRows, 'Galvanising OUT – per mark': galvRows, Inputs: inputs });
  if (!ctx.apply || !user) return report();

  // ---------------------------------------------------------------- apply
  if (apprPending) throw new Error(`Approval request #${APPROVAL} (B1 on store row #${ROW}) is still ${appr!.status} – reject it first, then apply.`);
  if (e10Problems.length) throw new Error(e10Problems.join('; '));
  if (input.errors.length) throw new Error(`Input: ${input.errors.join('; ')}`);
  if (needMark.length) throw new Error(`Mark needed for entr${needMark.length === 1 ? 'y' : 'ies'} ${needMark.map((e) => `#${e.entry_id}`).join(', ')} – give E<no>=M1 or M2.`);
  if (rowUsed === 'PROVEN' && (otherHolds.length || rowProblems.length)) throw new Error(`Store row #${ROW}: ${[...rowProblems, ...otherHolds.map((h) => `pending request #${h.id}`)].join('; ')}.`);
  const by = user.name;
  const admin = { id: user.id, name: by, role: 'Admin' } as unknown as AuthUser;
  const log = (tx: typeof prisma, table: string, id: number, field: string, from: unknown, to: unknown) =>
    tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: String(from ?? '').slice(0, 5000), newValue: String(to ?? '').slice(0, 5000), userId: user.id, userName: by } });
  const done: Row[] = [];
  const STAGE = ['CROPPING', 'SHEARING', 'PUNCHING', 'DRILLING', 'NOTCHING', 'BENDING', 'WELDING', 'ANNEALING', 'THREADING', 'NUMBERING', 'OTHER'];
  type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
  type CardOut = { plan: { id: number; planNo: string }; card: { id: number; cardNo: string }; lines: Map<string, number>; opMachine: Map<string, { id: number; code: string } | null> };
  // One plan + card (same structure as a generated card): pieces per mark + cut operation, all already cut / to be entered.
  const makeCard = async (tx: Tx, a: { date: string; sk: string; label: string; barMm: number; ppb: number; source: string; qtyBars: number; note: string; parts: { mark: string; op: string; pcs: number }[] }): Promise<CardOut> => {
    const t = tx as unknown as typeof prisma;
    const ymd = a.date.replace(/-/g, '').slice(2);
    let n = await tx.dailyPlan.count({ where: { planDate: new Date(`${a.date}T00:00:00Z`) } });
    let planNo = `DP-${ymd}-${++n}`;
    while (await tx.dailyPlan.findUnique({ where: { planNo } })) planNo = `DP-${ymd}-${++n}`;
    const plan = await tx.dailyPlan.create({ data: { planNo, planDate: new Date(`${a.date}T00:00:00Z`), note: `${PO} M1 / M2 – ${a.note} (${NOTE})`, createdBy: by, createdById: user.id } });
    const kpm = num(mmLatest.get('M1')?.kg_per_m ?? mmLatest.get('M2')?.kg_per_m) || null;
    const total = a.parts.reduce((s, p) => s + p.pcs, 0);
    const barsUsed = Math.ceil(total / Math.max(1, a.ppb));
    const pl = await tx.dailyPlanLine.create({ data: { planId: plan.id, lineNo: 1, item: `${PO} M1 / M2`, sectionKey: a.sk, sectionLabel: a.label, barLengthMm: a.barMm, qtyBars: a.qtyBars, qtyKg: kpm && a.qtyBars ? r3((a.qtyBars * a.barMm * kpm) / 1000) : null, kgPerM: kpm, source: a.source, remarks: `${a.note} – ${NOTE}` } });
    const prefix = `PC-${ymd}-`;
    let cn = await tx.planCard.count({ where: { cardNo: { startsWith: prefix } } });
    let cardNo = `${prefix}${String(++cn).padStart(3, '0')}`;
    while (await tx.planCard.findUnique({ where: { cardNo } })) cardNo = `${prefix}${String(++cn).padStart(3, '0')}`;
    const seq = a.parts.flatMap((p) => Array.from({ length: p.pcs }, () => p.mark));
    const groups = new Map<string, { marks: string[]; bars: number }>();
    for (let i = 0; i < seq.length; i += Math.max(1, a.ppb)) {
      const b = seq.slice(i, i + Math.max(1, a.ppb));
      groups.set(b.join(','), { marks: b, bars: (groups.get(b.join(','))?.bars ?? 0) + 1 });
    }
    const pattern = [...groups.values()].map((g) => {
      const scrap = a.barMm - g.marks.length * (PIECE_MM + kerf);
      return { cuts: g.marks.map(() => PIECE_MM), tags: g.marks.map((m) => ({ lengthMm: PIECE_MM, orderId, poNumber: PO, markNo: m, key: String(mmLatest.get(m)?.id ?? '') })), bars: g.bars, scrapMm: scrap, scrapPct: Math.round((scrap / a.barMm) * 10000) / 100 };
    });
    const scrapMm = barsUsed ? Math.round(pattern.reduce((s, p) => s + p.scrapMm * p.bars, 0) / barsUsed) : 0;
    const card = await tx.planCard.create({ data: { cardNo, planId: plan.id, planLineId: pl.id, cardDate: new Date(`${a.date}T00:00:00Z`), sectionKey: a.sk, sectionLabel: a.label, barLengthMm: a.barMm, cuttingPattern: pattern as unknown as Prisma.InputJsonValue, barsUsed, scrapMm, scrapPct: Math.round((scrapMm / a.barMm) * 10000) / 100, pieces: total } });
    const opTotals = new Map<string, { pcs: number; kg: number | null }>();
    const lines = new Map<string, number>();
    for (const part of a.parts) {
      if (!part.pcs) continue;
      const p = mmLatest.get(part.mark);
      if (!p) throw new Error(`${part.mark} is not on the current BOM upload #${latest.id}.`);
      const route = routeFor(part.mark, part.op);
      const unit = num(p.unit_wt_kg) || (num(p.kg_per_m) ? r3((num(p.kg_per_m) * PIECE_MM) / 1000) : 0) || null;
      const kg = unit ? r3(unit * part.pcs) : null;
      for (const r of route) {
        const tt = opTotals.get(r.op) ?? { pcs: 0, kg: 0 };
        tt.pcs += part.pcs;
        tt.kg = tt.kg === null || kg === null ? null : r3(tt.kg + kg);
        opTotals.set(r.op, tt);
      }
      const line = await tx.planCardLine.create({
        data: {
          cardId: card.id, cardNo, orderId, poNumber: PO, client: null, markNo: String(p.mark_no).trim(), bomLineId: Number(p.id), member: (p.description as string | null) ?? null,
          cutLengthMm: Number(p.length_mm ?? PIECE_MM), plannedPcs: part.pcs, unitWtKg: unit, approvedDrawingNo: drawingNo, processRoute: route as unknown as Prisma.InputJsonValue, routeSource: 'EDITED', routeHold: null,
          priority: 'HIGH', priorityNote: `Short supply – ${a.note} (${NOTE})`,
        },
      });
      lines.set(`${part.mark}|${part.op}`, line.id);
    }
    const ops = [...opTotals.keys()].sort((x, y) => (CUTS.includes(x) && !CUTS.includes(y) ? -1 : CUTS.includes(y) && !CUTS.includes(x) ? 1 : STAGE.indexOf(x) - STAGE.indexOf(y)));
    const opMachine = new Map<string, { id: number; code: string } | null>();
    for (const [k, op] of ops.entries()) {
      const mch = mappedMachine(a.sk, op, secMap, machines) ?? defaultMachine(op as Op, machines);
      opMachine.set(op, mch ? { id: mch.id, code: mch.code } : null);
      await tx.cardOperation.create({ data: { cardId: card.id, cardNo, operation: op, machineId: mch?.id ?? null, machineCode: mch?.code ?? null, sequence: k + 1, plannedPcs: opTotals.get(op)!.pcs, plannedKg: opTotals.get(op)!.kg } });
    }
    await log(t, 'production_card', card.id, 'ALL_FIELDS', 'NONE (New Record)', `${cardNo} (${plan.planNo}) ${a.label} ${a.barMm}: ${a.parts.map((p) => `${p.mark} ${p.pcs} (${p.op})`).join(', ')} – ${a.note}`);
    return { plan: { id: plan.id, planNo: plan.planNo }, card: { id: card.id, cardNo }, lines, opMachine };
  };
  // An entry booked elsewhere (another mark's card line / a BOM mark) back to "to be mapped" on M1 / M2 – its
  // production row goes (the mapping books it again), logged; Undo puts both back from the run's copy.
  const unbook = async (tx: Tx, e: Row, mark: string, why: string) => {
    const t = tx as unknown as typeof prisma;
    if (e.production_entries_id) await tx.$executeRawUnsafe('DELETE FROM production_entries WHERE id = $1', e.production_entries_id);
    await tx.$executeRawUnsafe(
      `UPDATE production_entry SET card_id = NULL, card_no = NULL, card_line_id = NULL, production_entries_id = NULL, mapped_bom_line_id = NULL, map_status = 'MANUAL', mapped_by = NULL, mapped_at = NULL, map_note = NULL, order_id = $2, manual_mark_no = $3 WHERE entry_id = $1`,
      e.entry_id, orderId, mark,
    );
    await log(t, 'production_entry', Number(e.entry_id), 'map_status (to be mapped on M1 / M2)', `${e.map_status ?? 'CARD'} ${e.card_no ?? ''} ${e.mark || ''} (production row ${e.production_entries_id ?? '–'})`, `MANUAL ${mark} – ${why}`);
  };

  const e10Parts = MARKS.map((m) => ({ mark: m, op: e10Op, pcs: e10ToCard.length ? (e10By.get(m) ?? 0) : 0 })).filter((p) => p.pcs > 0);
  const moveParts = new Map<string, { mark: string; op: string; pcs: number }>();
  for (const e of moves) {
    const k = `${markFor(e)}|${e.operation}`;
    moveParts.set(k, { mark: markFor(e)!, op: String(e.operation), pcs: (moveParts.get(k)?.pcs ?? 0) + num(e.qty_made) });
  }
  for (const m of MARKS) if ((input.pcs[m] ?? 0) > 0) {
    const k = `${m}|${routeCut}`;
    moveParts.set(k, { mark: m, op: routeCut, pcs: (moveParts.get(k)?.pcs ?? 0) + input.pcs[m] });
  }
  // Card B material (never "old stock" text unless consumed through it: the cutting path would take store bars).
  const lotIds = lotPieces.map((l) => `#${l.lotId}`).join(', ');
  const lotSource = newSource === 'LOT' ? `reserved new bar (Aanchal 1340 lot ${lotIds})` : newSource === 'ROW27' ? `store row #${ROW} as entry #10 – bars already taken there` : 'source to confirm (Satya) – Aanchal 1340 lot not on record';
  const bBarMm = newSource === 'LOT' ? lotBarMm : newSource === 'ROW27' ? rowMm : LOT_MM;
  const bPpb = newSource === 'ROW27' ? ppbRow : ppbLot;
  const newMaterial = newSource === 'LOT' ? 'NEW_BAR' : newSource === 'ROW27' ? 'OLD_STOCK' : '';
  const newMaterialText = newSource === 'LOT' ? `Aanchal 1340 Flat 75x6 × ${LOT_MM} lot ${lotIds}` : newSource === 'ROW27' ? `store row #${ROW}` : 'material source to confirm (Satya)';
  const cards = await prisma.$transaction(
    async (tx) => {
      const t = tx as unknown as typeof prisma;
      await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(20261201)');
      // 1. drawing no. on the M1 / M2 BOM lines (every upload of the order), only where blank / different.
      for (const p of mmPieces) {
        if (String(p.drawing ?? '') === drawingNo) continue;
        await tx.$executeRawUnsafe(`UPDATE bom_pieces SET raw = jsonb_set(coalesce(raw::jsonb, '{}'::jsonb), '{Drawing}', to_jsonb($2::text)) WHERE id = $1`, p.id, drawingNo);
        await log(t, 'bom_pieces', Number(p.id), 'raw.Drawing', p.drawing ?? '', `${drawingNo} (${NOTE}, Maintenance ORDER9_M1M2_0912)`);
      }
      // 3. old 133-set job lines of M1 / M2 with nothing cut -> 0 (no new M1 / M2 cut planned; the balance stays open).
      for (const l of jobLines.filter((x) => (MARKS as readonly string[]).includes(up(x.mark_no)) && num(x.cut) === 0 && num(x.pieces_planned) > 0)) {
        await tx.$executeRawUnsafe(`UPDATE production_job_lines SET pieces_planned = 0, hold_reason = concat_ws(' | ', nullif(hold_reason, ''), $2::text) WHERE id = $1`, l.id, `09-12-2026: M1 / M2 cut by entry #10 / Aanchal bars – short-supply balance open (${NOTE})`);
        await log(t, 'production_job_lines', Number(l.id), 'pieces_planned', l.pieces_planned, `0 (${NOTE})`);
      }
      // 4. store row #27 reserved to the order only when entry #10 is proven to be cut from it (it is consumed below).
      if (rowUsed === 'PROVEN' && e10Parts.length) {
        await tx.$executeRawUnsafe(`UPDATE rm_store_stock SET reserved_indent_no = $2, for_piece_length_mm = $3, note = concat_ws(' | ', nullif(note, ''), $4::text), updated_by_name = $5, updated_at = now() WHERE id = $1`, ROW, ind, PIECE_MM, `Used by entry #10 for ${PO} M1 / M2 (${NOTE})`, by);
        await log(t, 'rm_store_stock', ROW, 'reserved_indent_no', row?.reserved_indent_no ?? '', `${ind} – bars of entry #10 (${input.row27 === 'USED' ? 'Satya / Puja input' : evidence.join('; ')})`);
      }
      // 5. entries to bring onto M1 / M2 back to "to be mapped" (entry #10 off its BOM mark; others off their mark / card).
      for (const e of e10All.filter((x) => !x.card_line_id)) {
        const full = (await tx.$queryRawUnsafe<Row[]>(`SELECT entry_id, map_status, card_no, production_entries_id, manual_mark_no AS mark FROM production_entry WHERE entry_id = $1`, e.entry_id))[0];
        if (full.map_status !== 'MANUAL') await unbook(tx, full, up(full.mark), 'entry #10 = M1 / M2 cutting, onto the M1 / M2 card');
      }
      for (const e of moves) {
        if (e.map_status !== 'MANUAL' || e.card_line_id || Number(e.order_id) !== orderId || up(e.manual_mark_no) !== markFor(e)) await unbook(tx, e, markFor(e)!, `${PO} short-supply piece booked to ${e.mark || 'nothing'} – Puja 09-12-2026`);
        if (lot && e.material_source !== 'NEW_BAR') {
          await tx.$executeRawUnsafe(`UPDATE production_entry SET material_source = 'NEW_BAR', remark = concat_ws(' | ', nullif(remark, ''), $2::text) WHERE entry_id = $1`, e.entry_id, `Material: Aanchal ${lot.invoice_no ?? '1340'} Flat 75x6 × ${lot.measured_length_mm} lot #${lot.id}`);
          await log(t, 'production_entry', Number(e.entry_id), 'material_source', e.material_source ?? '', `NEW_BAR – Aanchal lot #${lot.id}`);
        }
      }
      // 6. cards: entry #10 (store row #27 bars if proven), the other pieces (Aanchal 6100 lot).
      const out: { a: CardOut | null; b: CardOut | null } = { a: null, b: null };
      const sk = String(row?.section_key ?? lot?.section_key ?? mmLatest.get('M1')?.section_key ?? '');
      const label = String(row?.section ?? 'Flat 75x6');
      const e10Date = String(e10[0]?.day ?? today);
      if (e10Parts.length)
        out.a = await makeCard(tx, {
          date: e10Date, sk, label, barMm: rowMm, ppb: ppbRow,
          source: rowUsed === 'PROVEN' ? `old stock (reserved ${ind}, store row #${ROW})` : `entry #10 – bars not confirmed (Satya to confirm store row #${ROW})`,
          qtyBars: rowUsed === 'PROVEN' ? Math.ceil(e10Parts.reduce((s, p) => s + p.pcs, 0) / Math.max(1, ppbRow)) : 0,
          note: `entry #10 (${rowUsed === 'PROVEN' ? `store row #${ROW}` : 'bars to confirm'})`, parts: e10Parts,
        });
      if (moveParts.size) {
        const dates = moves.map((e) => String(e.day)).sort();
        out.b = await makeCard(tx, {
          date: [input.date, ...dates].filter((x): x is string => !!x).sort()[0] ?? today, sk: String(lot?.section_key ?? sk), label, barMm: bBarMm, ppb: bPpb, source: lotSource,
          qtyBars: lot ? Math.ceil([...moveParts.values()].reduce((s, p) => s + p.pcs, 0) / Math.max(1, ppbLot)) : 0,
          note: newMaterialText, parts: [...moveParts.values()],
        });
      }
      return out;
    },
    { timeout: 120_000, maxWait: 15_000 },
  );

  const { attachPartDrawings, releasePlan, saveEntry, mapManualEntry, closePlan } = await import('@/modules/production/server/dailyPlan');
  const reason = `Puja 09-12-2026 – ${PO} M1 / M2 short supply already cut (Maintenance ORDER9_M1M2_0912)`;
  const released = new Set<number>();
  for (const c of [cards.a, cards.b]) {
    if (!c) continue;
    try {
      const notes = await attachPartDrawings([c.card.id], [orderId], admin, false);
      done.push({ item: `Card ${c.card.cardNo} part drawings`, value: Array.isArray(notes) ? notes.join('; ') || 'attached' : 'attached' });
    } catch (e) {
      done.push({ item: `Card ${c.card.cardNo} part drawings`, value: `not attached: ${(e as Error).message}` });
    }
    try {
      await releasePlan(c.plan.id, admin, reason);
      released.add(c.plan.id);
      done.push({ item: `Plan ${c.plan.planNo}`, value: 'RELEASED (validation override reason logged)' });
    } catch (e) {
      done.push({ item: `Plan ${c.plan.planNo}`, value: `stays DRAFT – ${(e as Error).message} (the entries still map onto a draft card; the OUT list counts them)` });
    }
  }
  // Mapping path (as /production/daily/map): entry #10 and the entries found onto the M1 / M2 card lines.
  const mapOne = async (c: CardOut | null, entryId: number, mark: string, op: string) => {
    const lineId = c?.lines.get(`${mark}|${op}`);
    if (!c || !lineId) return done.push({ item: `Entry #${entryId}`, value: `NOT mapped – no card line for ${mark} (${op})` });
    try {
      const r = await mapManualEntry({ entryId, cardLineId: lineId }, admin);
      add('4 Entry onto M1 / M2 card', PO, mark, drawingNo, c === cards.a ? `#${ROW}` : '', c.card.cardNo, 'booked to the BOM mark / another mark / unmapped', r.note, `entry #${entryId}`);
    } catch (e) {
      done.push({ item: `Entry #${entryId}`, value: `NOT mapped: ${(e as Error).message}` });
    }
  };
  if (cards.a) for (const e of e10All.filter((x) => !x.card_line_id)) await mapOne(cards.a, Number(e.entry_id), up(e.manual_mark_no), e10Op);
  for (const e of moves) await mapOne(cards.b, Number(e.entry_id), markFor(e)!, String(e.operation));
  // New entries for the balance to the short supply (Puja 09-12-2026: the pieces exist and go to Unique today).
  if (cards.b) {
    for (const m of MARKS) {
      const pcs = input.pcs[m] ?? 0;
      if (!pcs) continue;
      const lineId = cards.b.lines.get(`${m}|${routeCut}`);
      const mch = cards.b.opMachine.get(routeCut);
      if (!lineId || !mch) {
        done.push({ item: `New cutting ${m}`, value: 'NOT posted – no card line / machine' });
        continue;
      }
      try {
        const r = await saveEntry({ cardLineId: lineId, machineId: mch.id, operation: routeCut, qty: String(pcs), remark: balRemark(newMaterialText), date: input.date, shift: input.shift ?? 'A', operatorName: input.operator ?? '', labourBy: input.labourBy ?? '', materialSource: newMaterial, confirmRepeat: true }, admin);
        add('4 New cutting entry', PO, m, drawingNo, newSource === 'ROW27' ? `#${ROW}` : '', cards.b.card.cardNo, `found ${foundBy.get(m)} of ${shortOf(m)}`, `${pcs} pcs cut on ${input.date} – ${newMaterialText} (${mch.code})`, `entry #${(r as { entryId?: number }).entryId ?? '?'}${newSource === 'TO_CONFIRM' ? ' – FLAG: material source to confirm' : ''}`);
      } catch (e) {
        done.push({ item: `New cutting ${m}`, value: `NOT posted: ${(e as Error).message}` });
      }
    }
  }
  // Material of every balance entry (posted now or by an earlier apply, e.g. run #59) split over the Aanchal 1340 lots
  // holding OZ26826-003's bars (allocated bars × pieces per bar, lot by lot); only a different text / source is
  // written (idempotent), logged – Undo puts the entry back from the run's copy.
  if (lotPieces.length) {
    const bal = await q(
      `SELECT e.entry_id, e.qty_made, e.remark, e.material_source, upper(btrim(l.mark_no)) AS mark, e.card_no FROM production_entry e JOIN production_card_line l ON l.card_line_id = e.card_line_id
       WHERE l.order_id = $1 AND upper(btrim(l.mark_no)) = ANY($2::text[]) AND e.operation = ANY($3::text[]) AND e.remark LIKE $4 ORDER BY e.entry_id`,
      orderId, [...MARKS], CUT_OPS, `${BAL_MARK}%`,
    );
    const split = splitByLots(lotPieces, ppbLot, bal.map((e) => ({ id: Number(e.entry_id), pcs: num(e.qty_made) })));
    for (const e of bal) {
      const parts = split.byEntry.get(Number(e.entry_id)) ?? [];
      const remark = balRemark(lotText(parts));
      const src = parts.length ? 'NEW_BAR' : (e.material_source as string | null);
      if (remark === e.remark && src === e.material_source) continue;
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`UPDATE production_entry SET remark = $2, material_source = $3 WHERE entry_id = $1`, e.entry_id, remark, src);
        await log(tx as unknown as typeof prisma, 'production_entry', Number(e.entry_id), 'remark / material_source (lot)', `${e.material_source ?? ''} | ${e.remark ?? ''}`, `${src ?? ''} | ${remark}`);
      });
      add('4 Material of balance entry', PO, String(e.mark), drawingNo, '', String(e.card_no ?? ''), `${e.material_source ?? '–'}: ${String(e.remark ?? '').slice(0, 150)}`, `${src ?? '–'}: ${lotText(parts)}`, `entry #${e.entry_id}`);
    }
    if (split.over) done.push({ item: 'Balance pieces beyond the allocated 6100 bars', value: `${split.over} pcs – material to confirm (flag)` });
  }
  // Punching (Puja: "do the punching entry against M1/M2 as applicable"): every M1 / M2 card line of the order whose route
  // has punching / drilling gets stage entries for its cut pieces not yet punched, one per cutting entry with its date,
  // through the normal stage-entry path (machine of the card's punching operation). M1 = passed (no holes).
  const mmLines = await q(
    `SELECT l.card_line_id, l.card_id, l.card_no, upper(btrim(l.mark_no)) AS mark, l.process_route, p.status FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id
     WHERE l.order_id = $1 AND upper(btrim(l.mark_no)) = ANY($2::text[]) ORDER BY l.card_line_id`,
    orderId,
    [...MARKS],
  );
  for (const l of mmLines) {
    const r = routeOf(l.process_route);
    const holes = r.filter((x) => HOLE_OPS.includes(x));
    if (!holes.length) continue;
    const ents2 = await q(`SELECT entry_id, operation, qty_made, coalesce(entry_date, (entered_at + interval '330 minutes')::date)::text AS day FROM production_entry WHERE card_line_id = $1 ORDER BY 4, entry_id`, l.card_line_id);
    const cutEnts = ents2.filter((e) => CUTS.includes(String(e.operation)));
    for (const op of holes) {
      let left = cutEnts.reduce((s, e) => s + num(e.qty_made), 0) - ents2.filter((e) => e.operation === op).reduce((s, e) => s + num(e.qty_made), 0);
      if (left <= 0) continue;
      if (!['RELEASED', 'DRAFT'].includes(String(l.status))) {
        done.push({ item: `Punching ${l.mark} ${l.card_no}`, value: `NOT posted – card plan ${l.status} (${left} pcs) – flag` });
        continue;
      }
      const [co] = await q(`SELECT machine_id, machine_code FROM card_operation WHERE card_id = $1 AND operation = $2`, l.card_id, op);
      if (!co?.machine_id) {
        done.push({ item: `Punching ${l.mark} ${l.card_no}`, value: `NOT posted – no machine on the card's ${sLabel(op)} operation (section → machine map) – flag` });
        continue;
      }
      // Already punched pieces are taken against the earliest cutting entries first.
      let skip = ents2.filter((e) => e.operation === op).reduce((s, e) => s + num(e.qty_made), 0);
      for (const ce of cutEnts) {
        let pcs = num(ce.qty_made);
        const s = Math.min(skip, pcs);
        skip -= s;
        pcs = Math.min(pcs - s, left);
        if (pcs <= 0) continue;
        const note = NO_HOLES.has(String(l.mark)) ? PASS_NOTE : PUNCH_NOTE;
        try {
          const res = await saveEntry({ cardLineId: Number(l.card_line_id), machineId: Number(co.machine_id), operation: op, qty: String(pcs), remark: `${note} – cutting entry #${ce.entry_id}`, date: String(ce.day) > today ? today : String(ce.day), shift: 'A', confirmRepeat: true }, admin);
          left -= pcs;
          add('4 Punching entry', PO, String(l.mark), drawingNo, '', String(l.card_no), `cutting entry #${ce.entry_id}: ${ce.qty_made} pcs cut, ${sLabel(op)} 0`, `${sLabel(op)} ${pcs} pcs on ${ce.day} (${co.machine_code})`, `entry #${(res as { entryId?: number }).entryId ?? '?'} – ${note}`);
        } catch (e) {
          done.push({ item: `Punching ${l.mark} ${l.card_no} (cutting entry #${ce.entry_id})`, value: `NOT posted: ${(e as Error).message}` });
        }
      }
    }
  }
  // Store row #27 consumed through the card (the normal "cutting takes its bars off stock" path), when proven.
  if (cards.a && rowUsed === 'PROVEN') {
    try {
      const { consumeBarsForCard } = await import('@/modules/satya/server/physicalStock');
      const n = await prisma.$transaction((tx) => consumeBarsForCard(tx as never, cards.a!.card.id, by));
      const [after] = await q(`SELECT qty, active FROM rm_store_stock WHERE id = $1`, ROW);
      add('4 Store row consumed', PO, 'M1 / M2', '', `#${ROW}`, cards.a.card.cardNo, `${row?.qty} bars`, `${n} bar(s) used by card ${cards.a.card.cardNo}; row now ${after?.qty ?? '?'} (${after?.active ? 'active' : 'closed'}); left per bar ${fitRow.leftMm} mm = ${fitRow.leftMm >= minOffcut && minOffcut > 0 ? 'offcut' : 'scrap'} by the scrap rule`);
    } catch (e) {
      done.push({ item: `Store row #${ROW}`, value: `NOT consumed: ${(e as Error).message}` });
    }
  }
  // Released cards are fully cut: closed, so their bars are no longer "on plans".
  for (const c of [cards.a, cards.b]) {
    if (!c || !released.has(c.plan.id)) continue;
    try {
      await closePlan(c.plan.id, admin);
      done.push({ item: `Plan ${c.plan.planNo}`, value: 'CLOSED – all pieces cut' });
    } catch (e) {
      done.push({ item: `Plan ${c.plan.planNo}`, value: `not closed: ${(e as Error).message}` });
    }
  }
  // Hold point 4.1 for the M1 / M2 pieces ready (only with a QAP 4.1 checkpoint not released at order level).
  const fab2 = await getFabReleases(orderId).catch(() => null);
  const ready = await orderMarkStages(orderId, { forGalv: true }).catch(() => []);
  if (fab2?.hasQap && fab2.hasCheckpoint && !fab2.orderReleased) {
    const lines = MARKS.map((m) => {
      const g = ready.find((x) => up(x.markNo) === m);
      const rel = fab2.byMark.find((b) => b.markNo === m)?.released ?? 0;
      return { markNo: m, pieces: Math.max(0, (g?.stages[g.stages.length - 1]?.doneNos ?? 0) - rel) };
    }).filter((l) => l.pieces > 0);
    if (lines.length) {
      try {
        const { addFabRelease } = await import('@/modules/qa/server/phase2');
        const r = await addFabRelease(orderId, { releasedDate: today, lines, recordsNote: `Released on Puja's instruction 09-12-2026 (${NOTE}, Maintenance ORDER9_M1M2_0912)` }, admin);
        for (const l of lines) add('5 Hold point 4.1', PO, l.markNo, drawingNo, '', '', `released ${fab2.byMark.find((b) => b.markNo === l.markNo)?.released ?? 0}`, `+${l.pieces} released (${r.releaseNo})`, "Puja's instruction 09-12-2026");
      } catch (e) {
        done.push({ item: '4.1 release', value: `NOT recorded: ${(e as Error).message}` });
      }
    } else done.push({ item: '4.1 release', value: 'no M1 / M2 piece ready at the last stage – nothing released' });
  } else done.push({ item: '4.1 release', value: fab2 ? (!fab2.hasQap ? 'order has no QAP – no 4.1 hold' : !fab2.hasCheckpoint ? 'no 4.1 checkpoint – no hold' : `order-level 4.1 released ${fab2.orderReleased}`) : 'not read' });
  const outNow = new Map(galvOut.map((g) => [g.mark, Number(g.out)]));
  for (const g of ready.filter((x) => (MARKS as readonly string[]).includes(up(x.markNo)))) {
    const last = g.stages[g.stages.length - 1];
    done.push({ item: `Galvanising OUT list – ${g.markNo}`, value: `${Math.max(0, (last?.doneNos ?? 0) - (outNow.get(up(g.markNo)) ?? 0))} pcs ready to send (${g.stages.map((s) => `${s.label} ${s.doneNos}`).join(', ')}; sent ${outNow.get(up(g.markNo)) ?? 0})` });
  }
  return report([{ item: 'Cards made', value: [cards.a, cards.b].filter(Boolean).map((c) => `${c!.card.cardNo} (plan ${c!.plan.planNo})`).join(', ') || 'none' }, ...done]);
}

