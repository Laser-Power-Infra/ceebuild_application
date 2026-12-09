// ORDER9_M1M2_0912 – PO OZ26826-003 (Badarpur / Assam DTR fencing, 100 sets) M1 / M2 short supply (Puja 09-12-2026:
// "M1/M2 galvanising OUT is not showing"). Scope = M1 and M2 ONLY; the other 13 marks are listed, never changed.
//  1. Drawing link: approved drawing RDSS/ASSAM/22 (Approved Drawing Library, latest revision) on the M1 / M2 BOM lines
//     (raw "Drawing", only where blank / different, edit_logs). The card hold "Drawing missing" clears when the library
//     row is APPROVED; the release check needs the sheet uploaded or the approval letter (approvedByLetter). Nothing is
//     invented: a missing library row / sheet is reported.
//  2. Re-plan M1 / M2 at the short-supply qty (recorded Rangia store shortage, Puja's correction via the input) less the
//     pieces already cut; the old 133-set cutting-job lines of M1 / M2 with nothing cut go to 0 (re-planned on the new
//     card). The other marks' 133 -> 100 set figures are information only.
//  3. Store row #27 (Flat 75x6 × 6000 × 7, kept for OZ26826-003 M1 / M2) reserved to the order (IND-<order>-STOCK, as
//     applyStockAssign) and one cutting card from it (1450 mm × pieces per bar with plan_settings kerf), released with
//     the logged Admin reason. Apply is refused while approval request #27 (B1, same bars) is still PENDING.
//  4. Galvanising OUT: why M1 / M2 are not offered (reasons per mark). Inputs (optional box): cutting date + pcs per mark
//     -> back-dated cutting entries through the normal entry path; then hold point 4.1 released for the M1 / M2 pieces
//     ready (QA fab-lot release, "Puja's instruction 09-12-2026"). No challan is made – Puja makes the OUT challan.
//  Undo = card / plan / entries / scrap rows / 4.1 release deleted, store row, BOM lines and old job lines back from the
//  run's copy. Pure helpers in src/lib/orders/m1m2Short.ts (tests/m1m2Short.test.ts).
import type { Prisma } from '@prisma/client';
import type { AuthUser } from '@/lib/auth/server';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { barFit, openShort, parseM1M2Input, piecesPerBar, splitByOpen } from '@/lib/orders/m1m2Short';

export const ORDER9_M1M2_LABEL =
  'OZ26826-003 (Assam DTR fencing, 100 sets) – M1 / M2 short supply only (Puja 09-12-2026): approved drawing RDSS/ASSAM/22 linked to M1 / M2; M1 / M2 re-planned at the short-supply qty less pieces cut; store row #27 Flat 75x6 6000 × 7 reserved to the order + one cutting card (1450 × 4 per bar); why M1 / M2 are not on the galvanising OUT list; optional input "date=yyyy-mm-dd; M1=pcs; M2=pcs" = back-dated cutting entries + hold point 4.1 released for the ready pieces (no challan – Puja makes it). Other 13 marks listed only. Refused while approval #27 is pending.';

const PO_KEY = 'OZ26826003';
const DRG = 'RDSS/ASSAM/22';
const MARKS = ['M1', 'M2'] as const;
const ROW = 27;
const APPROVAL = 27;
const PIECE_MM = 1450;
/** Short supply recorded at the Rangia store (24-11-2026, R93 short-supply list, Puja 05-12-2026): 225 M1 + 90 M2. */
const SHORT_RECORDED: Record<string, number> = { M1: 225, M2: 90 };
const NOTE = 'M1/M2 short supply – Puja 09-12-2026';
const CUT_OPS = ['CROPPING', 'SHEARING'];
/** Hole stages taken off M1 / M2 (Puja 09-12-2026: no punching). */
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

  // Step 2: plan old (133-set cutting jobs / cards) -> new.
  const jobLines = await q(
    `SELECT l.id, l.mark_no, l.pieces_planned, l.hold_reason, j.job_no, j.created_by_name, j.created_at, coalesce((SELECT sum(b.pieces_cut) FROM production_job_bookings b WHERE b.job_line_id = l.id), 0)::int AS cut
     FROM production_job_lines l JOIN production_jobs j ON j.id = l.job_id WHERE j.order_id = $1 ORDER BY l.id`,
    orderId,
  );
  const cardLines = await q(
    `SELECT l.card_line_id, l.card_id, l.card_no, l.mark_no, l.planned_pcs, l.route_hold, l.process_route, p.plan_no, p.status,
       (SELECT coalesce(jsonb_object_agg(x.operation, x.qty), '{}'::jsonb) FROM (SELECT e.operation, sum(e.qty_made)::int AS qty FROM production_entry e WHERE e.card_line_id = l.card_line_id GROUP BY 1) x) AS made
     FROM production_card_line l JOIN production_card c ON c.card_id = l.card_id JOIN daily_plan p ON p.plan_id = c.plan_id WHERE l.order_id = $1 ORDER BY l.card_line_id`,
    orderId,
  );
  const cutRows = await q<{ mark: string; pcs: number }>(`SELECT upper(btrim(mark_no)) AS mark, coalesce(sum(pieces), 0)::int AS pcs FROM production_entries WHERE order_id = $1 AND operation = ANY($2::text[]) GROUP BY 1`, orderId, CUT_OPS);
  const offCard = await q<{ mark: string; pcs: number }>(
    `SELECT upper(btrim(p.mark_no)) AS mark, coalesce(sum(e.qty_made), 0)::int AS pcs FROM production_entry e JOIN bom_pieces p ON p.id = e.mapped_bom_line_id WHERE e.order_id = $1 AND e.card_line_id IS NULL AND e.map_status = 'MAPPED' AND e.operation = ANY($2::text[]) GROUP BY 1`,
    orderId,
    CUT_OPS,
  );
  const cutBy = new Map(cutRows.map((r) => [r.mark, Number(r.pcs)]));
  for (const r of offCard) if (!cutBy.has(r.mark)) cutBy.set(r.mark, Number(r.pcs));
  const input = parseM1M2Input(ctx.inputText ?? ctx.from ?? '', MARKS, today);
  const shortOf = (m: string) => input.short[m] ?? SHORT_RECORDED[m];
  const open = MARKS.map((m) => ({ mark: m, open: openShort(shortOf(m), cutBy.get(m) ?? 0) }));

  for (const p of latestPieces) {
    const mark = up(p.mark_no);
    if (!mark || isMM(p)) continue;
    const old = jobLines.filter((l) => up(l.mark_no) === mark).reduce((a, l) => a + num(l.pieces_planned), 0);
    const oldCards = cardLines.filter((l) => up(l.mark_no) === mark).reduce((a, l) => a + num(l.planned_pcs), 0);
    add('2 Re-plan (information only – not changed)', PO, mark, String(p.drawing ?? '–'), '', '', `cutting jobs ${old} pcs, cards ${oldCards} pcs (133-set plan)`, `BOM ${num(p.total_qty)} pcs (100 sets) less cut ${cutBy.get(mark) ?? 0} = ${Math.max(0, num(p.total_qty) - (cutBy.get(mark) ?? 0))} pcs`, 'Puja 09-12-2026: only M1 / M2 re-planned');
  }

  // Step 3: store row #27, approval #27, kerf, pieces per bar.
  const [row] = await q(`SELECT id, section, section_key, length_mm, qty, kind, location, note, active, reserved_indent_no, not_to_cut, for_piece_length_mm FROM rm_store_stock WHERE id = $1`, ROW);
  const [appr] = await q(`SELECT id, type, status, summary, ref_table, ref_id, order_id FROM approval_requests WHERE id = $1`, APPROVAL);
  const otherHolds = await q(`SELECT id, type, status, summary FROM approval_requests WHERE ref_table = 'rm_store_stock' AND ref_id = $1 AND status IN ('PENDING', 'APPLYING') AND id <> $2`, ROW, APPROVAL);
  const { getPlanSettings } = await import('@/modules/settings/server');
  const ps = await getPlanSettings();
  const kerf = Number(ps.kerfMm ?? 3);
  const barMm = row ? Number(row.length_mm) : 6000;
  const ppb = piecesPerBar(barMm, PIECE_MM, kerf);
  const fit4 = barFit(barMm, PIECE_MM, 4, kerf);
  const { assignedIndentNo } = await import('@/lib/stores/stockReservation');
  const ind = assignedIndentNo(orderId);
  const rowProblems: string[] = [];
  if (!row) rowProblems.push(`store row #${ROW} not found`);
  else {
    if (!/^(FL|FLAT)75X6$/.test(key(row.section_key)) && !/^(FL|FLAT)75X6$/.test(key(row.section))) rowProblems.push(`section is ${row.section} (${row.section_key}), not Flat 75x6`);
    if (Number(row.length_mm) !== 6000) rowProblems.push(`length ${row.length_mm} mm, not 6000`);
    if (!row.active || num(row.qty) <= 0) rowProblems.push('not active / no bars');
    if (row.not_to_cut) rowProblems.push(`marked Not to be cut: ${row.not_to_cut}`);
    if (row.reserved_indent_no && row.reserved_indent_no !== ind) rowProblems.push(`already reserved to ${row.reserved_indent_no}`);
  }
  const bars = row ? Math.min(num(row.qty), 7) : 0;
  const cardCap = bars * ppb;
  const cardSplit = splitByOpen(cardCap, open);
  const cardPcs = cardSplit.reduce((a, s) => a + s.pcs, 0);
  const barsUsed = ppb ? Math.ceil(cardPcs / ppb) : 0;
  const apprPending = !!appr && ['PENDING', 'APPLYING'].includes(String(appr.status));
  add('3 Store row', PO, 'M1 / M2', drawingNo, `#${ROW}`, '', row ? `${row.section} ${row.length_mm} mm × ${row.qty} (${row.kind}), reserved ${row.reserved_indent_no ?? 'none'}, note "${row.note ?? ''}"` : 'not found', `reserved to ${ind} (${bars} bar(s), kept for piece length ${PIECE_MM} mm), note "${NOTE}"`, rowProblems.length ? `PROBLEM: ${rowProblems.join('; ')}` : 'verified Flat 75x6 × 6000');
  add('3 Bar fit', PO, 'M1 / M2', '', `#${ROW}`, '', `kerf ${kerf} mm (plan_settings)`, `4 × ${PIECE_MM} + 4 × ${kerf} = ${fit4.usedMm} mm ${fit4.fits ? '<=' : '>'} ${barMm} – ${fit4.fits ? 'fits' : 'DOES NOT FIT'}, left ${fit4.leftMm} mm per bar; ${ppb} pcs per bar`);
  add('3 Approval request', PO, 'B1', '', `#${ROW}`, '', appr ? `#${appr.id} ${appr.type} ${appr.status}: ${String(appr.summary ?? '').slice(0, 150)}` : `#${APPROVAL} not found`, apprPending ? 'STILL PENDING – apply refused (Puja rejects it in the UI first)' : 'not pending – OK', otherHolds.length ? `other pending requests on row #${ROW}: ${otherHolds.map((h) => `#${h.id} ${h.type}`).join(', ')}` : '');
  for (const m of MARKS) {
    const s = open.find((x) => x.mark === m)!;
    const p = mmLatest.get(m);
    const oldJ = jobLines.filter((l) => up(l.mark_no) === m);
    const oldC = cardLines.filter((l) => up(l.mark_no) === m);
    const onCard = cardSplit.find((x) => x.mark === m)!.pcs;
    add(
      '2 Re-plan M1 / M2',
      PO,
      m,
      drawingNo,
      `#${ROW}`,
      '(new card)',
      `cutting jobs ${oldJ.map((l) => `${l.job_no} ${l.pieces_planned} pcs (cut ${l.cut})`).join(', ') || 'none'}; cards ${oldC.map((l) => `${l.card_no} ${l.planned_pcs} pcs (${l.status})`).join(', ') || 'none'}; BOM ${p ? num(p.total_qty) : '–'} pcs`,
      `short supply ${shortOf(m)} pcs${input.short[m] !== undefined ? ' (Puja\'s input)' : ' (Rangia store record 24-11)'} – already cut ${cutBy.get(m) ?? 0} = open ${s.open}; on the new card from row #${ROW}: ${onCard} pcs; still to plan ${s.open - onCard} pcs (more Flat 75x6 needed)`,
      oldJ.some((l) => num(l.cut) > 0) ? 'old job lines with pieces cut are kept' : oldJ.length ? 'old job lines (nothing cut) -> 0 pcs, re-planned on the new card' : '',
    );
  }

  // Step 2b (Puja 09-12-2026: "M1 and M2 do not need punching – the entry still shows under punching, it should be ready
  // for galvanising"): route without the hole stages – mark_route_override (edited route wins over drawing steps) for
  // future cards, and the M1 / M2 card lines with no punching / drilling entered get the same route (their pieces cut
  // then sit at the last stage = ready for galvanising OUT). Lines with holes already entered are left as they are.
  const { orderRoute: oRoute, stageLabel: sLabel, CUT_STAGES: CUTS } = await import('@/lib/planning/prodStages');
  const { cutStep: cStep } = await import('@/lib/planning/jobSteps');
  const overrides = await q(`SELECT id, mark_no, route, reason, set_by FROM mark_route_override WHERE order_id = $1 AND upper(btrim(mark_no)) = ANY($2::text[])`, orderId, [...MARKS]);
  const routeOf = (v: unknown) => (Array.isArray(v) ? (v as { op: string }[]).map((r) => r.op) : []);
  const routeChanges: { mark: string; newRoute: string[]; lines: Row[]; override: Row | null }[] = [];
  for (const m of MARKS) {
    const p = mmLatest.get(m);
    const ov = overrides.find((x) => up(x.mark_no) === m) ?? null;
    const lines = cardLines.filter((l) => up(l.mark_no) === m);
    const oldRoute = ov ? (ov.route as string[]) : lines.length ? routeOf(lines[lines.length - 1].process_route) : [];
    const cut = (oldRoute.find((o) => CUTS.includes(o)) ?? cStep(String(p?.section_key ?? 'FL75X6')).op) as Parameters<typeof oRoute>[1];
    const newRoute = oRoute(oldRoute.filter((o) => !HOLE_OPS.includes(o)), cut);
    const change = lines.filter((l) => routeOf(l.process_route).some((o) => HOLE_OPS.includes(o)));
    const fixable = change.filter((l) => !HOLE_OPS.some((o) => num((l.made as Record<string, number> | null)?.[o]) > 0));
    routeChanges.push({ mark: m, newRoute, lines: fixable, override: ov });
    add('2b Route (no punching)', PO, m, drawingNo, '', '–', `edited route: ${ov ? (ov.route as string[]).map(sLabel).join(' -> ') : 'none (drawing / register)'}`, `edited route: ${newRoute.map(sLabel).join(' -> ')} (reason "No punching – Puja's instruction 09-12-2026")`);
    for (const l of lines) {
      const r = routeOf(l.process_route);
      const made = (l.made as Record<string, number> | null) ?? {};
      const cutDone = r.filter((o) => CUTS.includes(o)).reduce((a, o) => a + num(made[o]), 0);
      const stagesBefore = r.map((o) => `${sLabel(o)} ${num(made[o])}`).join(', ');
      const isFix = fixable.includes(l);
      const blocked = change.includes(l) && !isFix;
      const rAfter = isFix ? oRoute(r.filter((o) => !HOLE_OPS.includes(o)), (r.find((o) => CUTS.includes(o)) ?? cut) as Parameters<typeof oRoute>[1]) : r;
      add(
        '2b Route on card',
        PO,
        m,
        drawingNo,
        '',
        String(l.card_no),
        `${r.map(sLabel).join(' -> ') || '–'}; pcs per stage: ${stagesBefore || '–'} (planned ${l.planned_pcs}, ${l.status})`,
        isFix ? `${rAfter.map(sLabel).join(' -> ')}; ${cutDone} pcs cut = at the last stage – ready for galvanising OUT` : blocked ? 'not changed – punching / drilling already entered on this line' : 'not changed – no punching on this line',
      );
    }
  }
  const partDrgNote = 'M1 / M2 part drawing CB/CEE-000538/PD sheet 3 shows standard IS end holes "FOR APPROVAL" while M1 / M2 are now cut without punching – drawing NOT changed; flag for Puja / Satya (confirm holes or revise the part drawing).';
  add('2b Part drawing (flag only)', PO, 'M1 / M2', 'CB/CEE-000538/PD sheet 3', '', '', 'standard IS end holes – FOR APPROVAL', 'not changed', partDrgNote);

  // Step 4: galvanising OUT – why not offered (current state), per mark.
  const { orderMarkStages } = await import('@/modules/production/server/dailyPlan');
  const stNow = await orderMarkStages(orderId).catch(() => []);
  const stGalv = await orderMarkStages(orderId, { forGalv: true }).catch(() => []);
  const { getFabReleases } = await import('@/modules/qa/server/phase2');
  const fab = await getFabReleases(orderId).catch(() => null);
  const galvOut = await q<{ mark: string; out: number }>(`SELECT upper(btrim(l.mark_no)) AS mark, coalesce(sum(l.pieces), 0)::int AS out FROM galv_challan_lines l JOIN galv_challans c ON c.id = l.challan_id WHERE c.order_id = $1 AND c.direction = 'OUT' GROUP BY 1`, orderId);
  const legacyOut = await q<{ n: number }>(`SELECT count(*)::int AS n FROM jw_legacy_moves WHERE (upper(coalesce(remarks, '')) LIKE '%OZ26826%' OR upper(coalesce(item, '')) LIKE '%75X6%1450%')`).catch(() => [] as { n: number }[]);
  const galvRows: Row[] = [];
  for (const m of MARKS) {
    const p = mmLatest.get(m);
    const now = stNow.find((x) => up(x.markNo) === m);
    const g = stGalv.find((x) => up(x.markNo) === m);
    const lines = cardLines.filter((l) => up(l.mark_no) === m);
    const reasons: string[] = [];
    if (o.cancel_status) reasons.push(`order closed (${o.cancel_status})`);
    if (!p) reasons.push(`not on the current BOM upload #${latest.id} (${latest.file_name ?? ''})`);
    if (p?.supply_hold) reasons.push(`BOM line on supply hold: ${p.supply_hold_reason ?? ''}`);
    if (!lines.length) reasons.push('no production card line for the mark (the OUT list takes only marks on a card)');
    else if (!lines.some((l) => ['RELEASED', 'CLOSED'].includes(String(l.status)))) reasons.push(`card(s) ${lines.map((l) => `${l.card_no} (${l.status})`).join(', ')} not released`);
    const hold = lines.find((l) => l.route_hold)?.route_hold;
    if (hold) reasons.push(`card hold: ${hold}`);
    const last = now?.stages[now.stages.length - 1];
    if (lines.length && !(last?.doneNos ?? 0)) reasons.push(`no pieces entered on the card at the last stage (${last?.label ?? '–'})`);
    if (offCard.find((r) => r.mark === m)) reasons.push(`${offCard.find((r) => r.mark === m)!.pcs} pcs cut by manual entry mapped to the BOM (entry #10) were not counted by the OUT list – fixed in code (counted from now)`);
    const rel = fab?.byMark.find((b) => b.markNo === m);
    if (fab?.hasQap && fab.hasCheckpoint && !fab.orderReleased) reasons.push(`hold point 4.1: released ${rel?.released ?? 0}, sent ${rel?.sent ?? 0}`);
    galvRows.push({
      'PO no.': PO,
      Mark: m,
      'Drawing no.': p?.drawing ?? '–',
      'Card no.': lines.map((l) => l.card_no).join(', ') || '–',
      'Pieces cut': cutBy.get(m) ?? 0,
      'Last stage done (before fix)': last ? `${last.label} ${last.doneNos}` : '–',
      'Last stage done (OUT list, after fix)': g ? `${g.stages[g.stages.length - 1]?.label} ${g.stages[g.stages.length - 1]?.doneNos ?? 0}` : 'no card line yet',
      'Already OUT': galvOut.find((x) => x.mark === m)?.out ?? 0,
      '4.1': fab ? (!fab.hasQap ? 'no QAP (not needed)' : !fab.hasCheckpoint ? 'no 4.1 checkpoint' : fab.orderReleased ? `order released ${fab.orderReleased}` : `released ${rel?.released ?? 0}`) : '–',
      'Why not on the OUT list': reasons.join('; ') || 'should show',
    });
  }

  // Inputs (step 4) – never invented.
  const missing: string[] = [];
  if (!input.date) missing.push('cutting date (date=yyyy-mm-dd)');
  for (const m of MARKS) if (input.pcs[m] === undefined) missing.push(`pieces cut of ${m} on the new card (${m}=pcs, 0 if none)`);
  for (const m of MARKS) {
    const onCard = cardSplit.find((x) => x.mark === m)!.pcs;
    if ((input.pcs[m] ?? 0) > onCard) input.errors.push(`${m}=${input.pcs[m]} is more than the ${onCard} pcs on the new card`);
  }
  const inputs: Row[] = [
    { Input: 'Box text', Value: ctx.inputText ?? ctx.from ?? '(empty)' },
    { Input: 'Cutting date', Value: input.date ?? 'MISSING' },
    ...MARKS.map((m) => ({ Input: `${m} pieces cut on the card`, Value: input.pcs[m] ?? 'MISSING' })),
    ...MARKS.map((m) => ({ Input: `${m} short-supply qty`, Value: input.short[m] ?? `${SHORT_RECORDED[m]} (recorded, not overridden)` })),
    { Input: 'Shift / operator / labour', Value: `${input.shift ?? 'A'} / ${input.operator ?? '–'} / ${input.labourBy ?? 'not stated'}` },
    { Input: 'Errors', Value: input.errors.join('; ') || 'none' },
    { Input: 'Missing for the back-dated cutting', Value: missing.join('; ') || 'none – cutting entries will be posted' },
    { Input: 'How to give them', Value: 'Admin › Maintenance, box next to ORDER9_M1M2_0912: date=2026-12-09; M1=20; M2=8 (optional: shift=A; operator=Name; labour=inhouse; M1short=225; M2short=90)' },
  ];

  const summary: Row[] = [
    { item: ctx.apply ? 'APPLIED' : 'DRY RUN – nothing written', value: `${PO} (order #${orderId}), current BOM upload #${latest.id}` },
    { item: 'Approved drawing RDSS/ASSAM/22', value: libRow ? `${drawingNo} Rev ${libRow.revision} (library row #${libRow.id}) – ${sheet}` : `NOT in the Approved Drawing Library (${lib.length} row(s) of any status) – the hold will not clear` },
    { item: 'Card release check (approved sheet / letter)', value: releaseOk ? 'passes' : 'HELD – upload the approved sheet or record the approval letter' },
    ...MARKS.map((m) => ({ item: `${m} short supply / cut / open / on new card`, value: `${shortOf(m)} / ${cutBy.get(m) ?? 0} / ${open.find((x) => x.mark === m)!.open} / ${cardSplit.find((x) => x.mark === m)!.pcs}` })),
    { item: `Store row #${ROW}`, value: rowProblems.length ? `PROBLEM: ${rowProblems.join('; ')}` : `${row?.section} ${row?.length_mm} × ${row?.qty} -> ${ind}; ${bars} bar(s) × ${ppb} pcs = ${cardCap} pcs, card uses ${barsUsed} bar(s)` },
    { item: `Approval #${APPROVAL}`, value: appr ? `${appr.status}${apprPending ? ' – APPLY REFUSED until rejected' : ''}` : 'not found' },
    { item: 'M1 / M2 route (no punching)', value: routeChanges.map((rc) => `${rc.mark}: ${rc.newRoute.join(' > ')} (${rc.lines.length} card line(s) changed)`).join('; ') },
    { item: 'Part drawing – flag', value: partDrgNote },
    { item: 'Uncertain – Satya to confirm', value: `Entry #10 (04-12-2026, 28 pcs = 7 bars × 4) says "from the assigned 75x6 off-cut bars" – if those were the bars of row #${ROW}, the row is already used and the new card must not be cut.` },
    { item: 'Galvanising OUT legacy / challans', value: `${galvOut.length ? galvOut.map((g) => `${g.mark} ${g.out}`).join(', ') : 'no app OUT challan line for this order'}; gate-sheet / server-242 legacy moves naming OZ26826 / 75x6 1450: ${legacyOut[0]?.n ?? 'not loaded'}` },
    { item: 'Inputs', value: missing.length ? `missing: ${missing.join('; ')}` : `cutting ${input.date}: ${MARKS.map((m) => `${m} ${input.pcs[m]}`).join(', ')}` },
  ];
  const report = (extra: Row[] = []): JobReport => ({ Summary: [...summary, ...extra], 'Old vs new': steps, 'Galvanising OUT – why': galvRows, Inputs: inputs });
  if (!ctx.apply || !user) return report();

  // ---------------------------------------------------------------- apply
  if (apprPending) throw new Error(`Approval request #${APPROVAL} (B1 on store row #${ROW}) is still ${appr!.status} – reject it first, then apply.`);
  if (otherHolds.length) throw new Error(`Store row #${ROW} is held by pending request(s) ${otherHolds.map((h) => `#${h.id}`).join(', ')}.`);
  if (rowProblems.length) throw new Error(`Store row #${ROW}: ${rowProblems.join('; ')}.`);
  if (!fit4.fits || ppb < 1) throw new Error(`${PIECE_MM} mm does not fit the ${barMm} mm bar with kerf ${kerf} mm.`);
  if (input.errors.length) throw new Error(`Input: ${input.errors.join('; ')}`);
  const by = user.name;
  const admin = { id: user.id, name: by, role: 'Admin' } as unknown as AuthUser;
  const log = (tx: typeof prisma, table: string, id: number, field: string, from: unknown, to: unknown) =>
    tx.editLog.create({ data: { tableName: table, recordId: id, fieldName: field, oldValue: String(from ?? '').slice(0, 5000), newValue: String(to ?? '').slice(0, 5000), userId: user.id, userName: by } });
  const planDate = input.date && Object.values(input.pcs).some((n) => n > 0) ? input.date : today;
  const done: Row[] = [];
  const machines = await prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, operation: true } });
  const { sectionMachineMap } = await import('@/modules/production/server/sectionMachines');
  const { mappedMachine } = await import('@/lib/factory/machineTypeBoard');
  const { defaultMachine, routeFromRegister } = await import('@/lib/planning/dailyPlan');
  const { cutStep } = await import('@/lib/planning/jobSteps');
  const { orderRoute, stageLabel, CUT_STAGES } = await import('@/lib/planning/prodStages');
  const secMap = await sectionMachineMap();
  type Op = Parameters<typeof orderRoute>[1];

  const made = await prisma.$transaction(
    async (tx) => {
      const t = tx as unknown as typeof prisma;
      await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(20261201)');
      // 1. drawing no. on the M1 / M2 BOM lines (every upload of the order), only where blank / different.
      for (const p of mmPieces) {
        if (key(p.drawing) === key(drawingNo) && String(p.drawing) === drawingNo) continue;
        await tx.$executeRawUnsafe(`UPDATE bom_pieces SET raw = jsonb_set(coalesce(raw::jsonb, '{}'::jsonb), '{Drawing}', to_jsonb($2::text)) WHERE id = $1`, p.id, drawingNo);
        await log(t, 'bom_pieces', Number(p.id), 'raw.Drawing', p.drawing ?? '', `${drawingNo} (${NOTE}, Maintenance ORDER9_M1M2_0912)`);
      }
      // 3. store row #27 reserved to the order (as applyStockAssign: the whole row -> IND-<order>-STOCK).
      await tx.$executeRawUnsafe(`UPDATE rm_store_stock SET reserved_indent_no = $2, for_piece_length_mm = $3, note = concat_ws(' | ', nullif(note, ''), $4::text), updated_by_name = $5, updated_at = now() WHERE id = $1`, ROW, ind, PIECE_MM, `${NOTE} (kept for ${PO} M1 / M2)`, by);
      await log(t, 'rm_store_stock', ROW, 'reserved_indent_no', row!.reserved_indent_no ?? '', `${row!.qty} bar(s) to ${ind} (approved: Puja 09-12-2026 – ${NOTE})`);
      // 2. old 133-set job lines of M1 / M2 with nothing cut -> 0 (re-planned on the new card).
      for (const l of jobLines.filter((x) => (MARKS as readonly string[]).includes(up(x.mark_no)) && num(x.cut) === 0 && num(x.pieces_planned) > 0)) {
        await tx.$executeRawUnsafe(`UPDATE production_job_lines SET pieces_planned = 0, hold_reason = concat_ws(' | ', nullif(hold_reason, ''), $2::text) WHERE id = $1`, l.id, `Re-planned 09-12-2026 on the store row #${ROW} card (${NOTE})`);
        await log(t, 'production_job_lines', Number(l.id), 'pieces_planned', l.pieces_planned, `0 – re-planned on the new card (${NOTE})`);
      }
      // 2b. M1 / M2 without punching: edited route (as setMarkRoute) + the card lines with no hole stage entered.
      const why = "No punching – Puja's instruction 09-12-2026";
      for (const rc of routeChanges) {
        await tx.markRouteOverride.upsert({
          where: { orderId_markNo: { orderId, markNo: rc.mark } },
          create: { orderId, markNo: rc.mark, route: rc.newRoute, reason: why, setBy: by, setById: user.id },
          update: { route: rc.newRoute, reason: why, setBy: by, setById: user.id, setAt: new Date() },
        });
        await log(t, 'mark_route_override', rc.override ? Number(rc.override.id) : orderId, `route ${rc.mark}`, rc.override ? (rc.override.route as string[]).join(' > ') : 'AUTO (drawing / register)', `${rc.newRoute.join(' > ')} (${why})`);
        for (const l of rc.lines) {
          const r = routeOf(l.process_route);
          const cutOp = (r.find((o) => CUT_STAGES.includes(o)) ?? rc.newRoute[0]) as Op;
          const nr = orderRoute(r.filter((o) => !HOLE_OPS.includes(o)), cutOp).map((op) => ({ op, label: stageLabel(op) }));
          await tx.$executeRawUnsafe(`UPDATE production_card_line SET process_route = $2::jsonb, route_source = 'EDITED' WHERE card_line_id = $1`, l.card_line_id, JSON.stringify(nr));
          await log(t, 'production_card_line', Number(l.card_line_id), 'process_route', r.join(' > '), `${nr.map((x) => x.op).join(' > ')} (${why})`);
          // The card's hole operations lose this line's planned pieces (the operation row stays for its other lines).
          for (const op of HOLE_OPS.filter((o) => r.includes(o))) {
            const [co] = await tx.$queryRawUnsafe<Row[]>(`SELECT id, planned_pcs FROM card_operation WHERE card_id = $1 AND operation = $2`, l.card_id, op);
            if (!co) continue;
            const np = Math.max(0, num(co.planned_pcs) - num(l.planned_pcs));
            await tx.$executeRawUnsafe(`UPDATE card_operation SET planned_pcs = $2 WHERE id = $1`, co.id, np);
            await log(t, 'card_operation', Number(co.id), 'planned_pcs', co.planned_pcs, `${np} (${l.mark_no} off ${op}: ${why})`);
          }
        }
      }
      if (!cardPcs) return null;
      // 3b. one plan + card from row #27 (same structure as a generated card).
      const { markInfos: mInfos } = await import('@/modules/production/server/jobs');
      const infos2 = await mInfos(tx, orderId, Number(latest.id));
      const ymd = planDate.replace(/-/g, '').slice(2);
      let n = await tx.dailyPlan.count({ where: { planDate: new Date(`${planDate}T00:00:00Z`) } });
      let planNo = `DP-${ymd}-${++n}`;
      while (await tx.dailyPlan.findUnique({ where: { planNo } })) planNo = `DP-${ymd}-${++n}`;
      const plan = await tx.dailyPlan.create({ data: { planNo, planDate: new Date(`${planDate}T00:00:00Z`), note: `${PO} M1 / M2 short supply from store row #${ROW} (${NOTE})`, createdBy: by, createdById: user.id } });
      const sk = String(row!.section_key);
      const kpm = num(mmLatest.get('M1')?.kg_per_m ?? mmLatest.get('M2')?.kg_per_m) || null;
      const pl = await tx.dailyPlanLine.create({ data: { planId: plan.id, lineNo: 1, item: `${PO} M1 / M2`, sectionKey: sk, sectionLabel: String(row!.section), barLengthMm: barMm, qtyBars: barsUsed, qtyKg: kpm ? r3((barsUsed * barMm * kpm) / 1000) : null, kgPerM: kpm, source: `old stock (reserved ${ind}, store row #${ROW})`, remarks: NOTE } });
      const prefix = `PC-${ymd}-`;
      let cn = await tx.planCard.count({ where: { cardNo: { startsWith: prefix } } });
      let cardNo = `${prefix}${String(++cn).padStart(3, '0')}`;
      while (await tx.planCard.findUnique({ where: { cardNo } })) cardNo = `${prefix}${String(++cn).padStart(3, '0')}`;
      // Bars: pieces in mark order, ppb per bar; identical bars grouped.
      const seq = cardSplit.flatMap((s) => Array.from({ length: s.pcs }, () => s.mark));
      const barsList: string[][] = [];
      for (let i = 0; i < seq.length; i += ppb) barsList.push(seq.slice(i, i + ppb));
      const groups = new Map<string, { marks: string[]; bars: number }>();
      for (const b of barsList) groups.set(b.join(','), { marks: b, bars: (groups.get(b.join(','))?.bars ?? 0) + 1 });
      const pattern = [...groups.values()].map((g) => {
        const scrap = barMm - g.marks.length * (PIECE_MM + kerf);
        return { cuts: g.marks.map(() => PIECE_MM), tags: g.marks.map((m) => ({ lengthMm: PIECE_MM, orderId, poNumber: PO, markNo: m, key: String(mmLatest.get(m)?.id ?? '') })), bars: g.bars, scrapMm: scrap, scrapPct: Math.round((scrap / barMm) * 10000) / 100 };
      });
      const scrapMm = barsUsed ? Math.round(pattern.reduce((a, p) => a + p.scrapMm * p.bars, 0) / barsUsed) : 0;
      const card = await tx.planCard.create({
        data: { cardNo, planId: plan.id, planLineId: pl.id, cardDate: new Date(`${planDate}T00:00:00Z`), sectionKey: sk, sectionLabel: String(row!.section), barLengthMm: barMm, cuttingPattern: pattern as unknown as Prisma.InputJsonValue, barsUsed, scrapMm, scrapPct: Math.round((scrapMm / barMm) * 10000) / 100, pieces: cardPcs },
      });
      const opTotals = new Map<string, { pcs: number; kg: number | null }>();
      const lineOut: Row[] = [];
      for (const s of cardSplit) {
        if (!s.pcs) continue;
        const p = mmLatest.get(s.mark);
        if (!p) throw new Error(`${s.mark} is not on the current BOM upload #${latest.id}.`);
        const mi = infos2.get(`${splitMark(String(p.mark_no), p.length_mm == null ? null : Number(p.length_mm), drawingNo).mark}|${p.length_mm}`) ?? null;
        const ov = await tx.markRouteOverride.findFirst({ where: { orderId, markNo: { equals: s.mark, mode: 'insensitive' } } });
        const c0 = cutStep(sk);
        let route: { op: string; label: string }[];
        let routeSource: string;
        let hold: string | null = null;
        if (ov?.route.length) {
          route = orderRoute(ov.route, (ov.route.find((x) => CUT_STAGES.includes(x)) ?? c0.op) as Op).map((op) => ({ op, label: stageLabel(op) }));
          routeSource = 'EDITED';
        } else if (mi && !mi.hold && mi.steps.length) {
          route = [];
          for (const st of mi.steps) if (!route.some((r) => r.op === st.op)) route.push({ op: st.op, label: st.label });
          routeSource = 'DRAWING';
        } else {
          const reg = routeFromRegister((await tx.registerLine.findMany({ where: { orderId, duplicateOfId: null, markNo: { equals: s.mark, mode: 'insensitive' } }, select: { route: true } })).flatMap((r) => r.route));
          route = [{ op: c0.op, label: c0.label }, ...reg.map((op) => ({ op, label: stageLabel(op) }))];
          routeSource = reg.length ? 'REGISTER' : 'CUT_ONLY';
          hold = mi?.hold ?? 'Drawing missing – link the approved drawing for this mark';
          if (!reg.length) hold = `${hold}; no process route in the planning register – cutting only`;
        }
        const cutOp = (route.find((r) => CUT_STAGES.includes(r.op))?.op ?? c0.op) as Op;
        const labels = new Map(route.map((r) => [r.op, r.label]));
        route = orderRoute(route.map((r) => r.op), cutOp).map((op) => ({ op, label: labels.get(op) ?? stageLabel(op) }));
        const unit = num(p.unit_wt_kg) || (num(p.kg_per_m) ? r3((num(p.kg_per_m) * PIECE_MM) / 1000) : 0) || null;
        const kg = unit ? r3(unit * s.pcs) : null;
        for (const r of route) {
          const tt = opTotals.get(r.op) ?? { pcs: 0, kg: 0 };
          tt.pcs += s.pcs;
          tt.kg = tt.kg === null || kg === null ? null : r3(tt.kg + kg);
          opTotals.set(r.op, tt);
        }
        const line = await tx.planCardLine.create({
          data: {
            cardId: card.id, cardNo, orderId, poNumber: PO, client: null, markNo: String(p.mark_no).trim(), bomLineId: Number(p.id), member: (p.description as string | null) ?? null,
            cutLengthMm: Number(p.length_mm ?? PIECE_MM), plannedPcs: s.pcs, unitWtKg: unit, approvedDrawingNo: drawingNo, processRoute: route as unknown as Prisma.InputJsonValue, routeSource, routeHold: hold,
            priority: 'HIGH', priorityNote: `Short supply – store row #${ROW} kept for ${PO} M1 / M2 (${NOTE})`,
          },
        });
        lineOut.push({ mark: s.mark, lineId: line.id, pcs: s.pcs, route: route.map((r) => r.label).join(' -> '), routeSource, hold, cutOp });
      }
      const STAGE = ['CROPPING', 'SHEARING', 'PUNCHING', 'DRILLING', 'NOTCHING', 'BENDING', 'WELDING', 'ANNEALING', 'THREADING', 'NUMBERING', 'OTHER'];
      const ops = [...opTotals.keys()].sort((a, b) => (CUT_STAGES.includes(a) ? -1 : CUT_STAGES.includes(b) ? 1 : STAGE.indexOf(a) - STAGE.indexOf(b)));
      const opMachine = new Map<string, { id: number; code: string } | null>();
      for (const [k, op] of ops.entries()) {
        const mch = mappedMachine(sk, op, secMap, machines) ?? defaultMachine(op as Op, machines);
        opMachine.set(op, mch ? { id: mch.id, code: mch.code } : null);
        await tx.cardOperation.create({ data: { cardId: card.id, cardNo, operation: op, machineId: mch?.id ?? null, machineCode: mch?.code ?? null, sequence: k + 1, plannedPcs: opTotals.get(op)!.pcs, plannedKg: opTotals.get(op)!.kg } });
      }
      await log(t, 'production_card', card.id, 'ALL_FIELDS', 'NONE (New Record)', `${cardNo} (${plan.planNo}) ${row!.section} ${barMm} × ${barsUsed} bar(s) from store row #${ROW}: ${cardSplit.map((s) => `${s.mark} ${s.pcs}`).join(', ')} – ${NOTE}`);
      return { plan, card, lineOut, opMachine };
    },
    { timeout: 120_000, maxWait: 15_000 },
  );
  let released = false;
  if (!made) done.push({ item: 'Cutting card', value: 'nothing open for M1 / M2 – no card made (route fix applied)' });
  else {
  for (const l of made.lineOut)
    add('3 Cutting card (made)', PO, String(l.mark), drawingNo, `#${ROW}`, made.card.cardNo, '–', `${l.pcs} pcs × ${PIECE_MM} mm, route ${l.route} (${l.routeSource})${l.hold ? `, HOLD: ${l.hold}` : ''}`, `plan ${made.plan.planNo} dated ${planDate}`);
  for (const [op, m] of made.opMachine) done.push({ item: `Card ${made.card.cardNo} ${op}`, value: m ? `machine ${m.code}` : 'NO MACHINE – choose one before release' });

  const { attachPartDrawings, releasePlan, saveEntry } = await import('@/modules/production/server/dailyPlan');
  try {
    const notes = await attachPartDrawings([made.card.id], [orderId], admin, false);
    done.push({ item: 'Part drawings on the card', value: Array.isArray(notes) ? notes.join('; ') || 'attached' : 'attached' });
  } catch (e) {
    done.push({ item: 'Part drawings on the card', value: `not attached: ${(e as Error).message}` });
  }
  try {
    await releasePlan(made.plan.id, admin, `Puja 09-12-2026 – ${PO} M1 / M2 short supply from store row #${ROW} (Maintenance ORDER9_M1M2_0912)`);
    released = true;
    done.push({ item: `Plan ${made.plan.planNo}`, value: 'RELEASED (validation override reason logged)' });
  } catch (e) {
    done.push({ item: `Plan ${made.plan.planNo}`, value: `stays DRAFT – release refused: ${(e as Error).message} (entries are still allowed on a draft card; the OUT list counts them)` });
  }
  // 4. back-dated cutting entries – only from the inputs.
  for (const l of made.lineOut) {
    const pcs = input.pcs[String(l.mark)] ?? 0;
    if (!pcs) continue;
    const m = made.opMachine.get(String(l.cutOp));
    if (!m) {
      done.push({ item: `Cutting ${l.mark}`, value: 'NOT posted – no machine for the cutting stage' });
      continue;
    }
    try {
      const r = await saveEntry(
        { cardLineId: l.lineId, machineId: m.id, operation: l.cutOp, qty: String(pcs), remark: `Back-dated cutting – Puja's instruction 09-12-2026 (${NOTE}, Maintenance ORDER9_M1M2_0912)`, date: input.date, shift: input.shift ?? 'A', operatorName: input.operator ?? '', labourBy: input.labourBy ?? '', materialSource: 'OLD_STOCK', confirmRepeat: true },
        admin,
      );
      add('4 Cutting entry (back-dated)', PO, String(l.mark), drawingNo, `#${ROW}`, made.card.cardNo, '0 pcs cut on the card', `${pcs} pcs cut on ${input.date} (${m.code})`, `entry #${(r as { entryId?: number }).entryId ?? '?'}${(r as { scrapNote?: string }).scrapNote ? ` – ${(r as { scrapNote?: string }).scrapNote}` : ''}`);
    } catch (e) {
      done.push({ item: `Cutting ${l.mark}`, value: `NOT posted: ${(e as Error).message}` });
    }
  }
  }
  // 4b. hold point 4.1 for the M1 / M2 pieces ready (only with a QAP 4.1 checkpoint not released at order level).
  const fab2 = await getFabReleases(orderId).catch(() => null);
  const ready = await orderMarkStages(orderId, { forGalv: true }).catch(() => []);
  if (fab2?.hasQap && fab2.hasCheckpoint && !fab2.orderReleased) {
    const lines = MARKS.map((m) => {
      const g = ready.find((x) => up(x.markNo) === m);
      const doneLast = g?.stages[g.stages.length - 1]?.doneNos ?? 0;
      const rel = fab2.byMark.find((b) => b.markNo === m)?.released ?? 0;
      return { markNo: m, pieces: Math.max(0, doneLast - rel) };
    }).filter((l) => l.pieces > 0);
    if (lines.length) {
      try {
        const { addFabRelease } = await import('@/modules/qa/server/phase2');
        const r = await addFabRelease(orderId, { releasedDate: today, lines, recordsNote: `Released on Puja's instruction 09-12-2026 (${NOTE}, Maintenance ORDER9_M1M2_0912)` }, admin);
        for (const l of lines) add('4 Hold point 4.1', PO, l.markNo, drawingNo, '', made?.card.cardNo ?? '–', `released ${fab2.byMark.find((b) => b.markNo === l.markNo)?.released ?? 0}`, `+${l.pieces} released (${r.releaseNo})`, "Puja's instruction 09-12-2026");
      } catch (e) {
        done.push({ item: '4.1 release', value: `NOT recorded: ${(e as Error).message}` });
      }
    } else done.push({ item: '4.1 release', value: 'no M1 / M2 piece ready at the last stage – nothing released' });
  } else done.push({ item: '4.1 release', value: fab2 ? (!fab2.hasQap ? 'order has no QAP – no 4.1 hold' : !fab2.hasCheckpoint ? 'no 4.1 checkpoint – no hold' : `order-level 4.1 released ${fab2.orderReleased}`) : 'not read' });
  const after = (await orderMarkStages(orderId, { forGalv: true }).catch(() => [])).filter((x) => (MARKS as readonly string[]).includes(up(x.markNo)));
  const outNow = new Map(galvOut.map((g) => [g.mark, Number(g.out)]));
  for (const g of after) {
    const last = g.stages[g.stages.length - 1];
    done.push({ item: `Galvanising OUT list – ${g.markNo}`, value: `${Math.max(0, (last?.doneNos ?? 0) - (outNow.get(up(g.markNo)) ?? 0))} pcs ready to send (${last?.label ?? '–'} ${last?.doneNos ?? 0}, sent ${outNow.get(up(g.markNo)) ?? 0})${released ? '' : ' – plan not released'}` });
  }
  return report([{ item: 'Card made', value: made ? `${made.card.cardNo} (plan ${made.plan.planNo})` : 'none' }, ...done]);
}
