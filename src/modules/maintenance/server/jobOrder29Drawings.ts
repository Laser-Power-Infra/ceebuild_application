// Order "PO AWAITED – ADV-33SETS" (Assam DTR fencing, 33 sets, docket CEE-000542; split from Tally order OZ26826-003)
// – Puja 09-12-2026: BOM Rev 3 is a draft, the validate button does not show and "Drawings & mapping" stays at
// "Loading the item mapping…".
//  0. Diagnosis (dry run and apply): the mapping and the BOM tab are loaded here on the server for both orders – time
//     taken and the exact error, if any – plus what the "✓ Correct BOM" button needs (latest BOM, status, rows with
//     issues and why, item-master items "To verify").
//  1. Approved drawing RDSS/ASSAM/22 (the file already used for OZ26826-003, kind APPROVED) linked to this order's
//     Documents → Drawings & mapping – and to OZ26826-003 when missing there – as a new drawing_files row pointing at
//     the SAME stored file (S3 key); nothing re-uploaded.
//  2. Every Rev 3 mark gets RDSS/ASSAM/22 as its drawing no. (the BOM line's "Drawing" value the mapping reads); when
//     the Approved Drawing Library has RDSS/ASSAM/22 with a line list, only marks on that list are set (the others
//     stay linked to the drawing at order level, "not checked" – never a mark invented on the drawing). The production
//     / part drawings of OZ26826-003 (CB/CEE-000538/PD …) are linked to the same marks of this order (new rows, same
//     files, same page map). Marks that match nothing are listed.
//  3. Item master "To verify" CB-0444 / CB-0875 / CB-0878 / CB-0879: standard kg/m (flats / rounds by formula, pipe by
//     IS 1239 Pt 1 for the class written on the item / BOM line – no class = "class to confirm", nothing changed),
//     placeholder kg/m in the section master replaced, item confirmed (status ACTIVE), and the draft BOM lines of the
//     same mark + length re-weighed (kg/m, kg / pc, total kg). Old vs new in the report.
// Undo: added drawing rows deleted; BOM lines, section master rows and items back from the run's copy.
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';
import { itemStandardKgm, pieceWeights } from '@/lib/bom/itemStdWeight';

export const ORDER29_LABEL =
  'Order "PO AWAITED – ADV-33SETS" (Assam DTR fencing 33 sets, docket CEE-000542; Puja 09-12-2026): (0) diagnosis – Drawings & mapping and BOM tab loaded on the server (time / exact error), what "✓ Correct BOM" needs; (1) approved drawing RDSS/ASSAM/22 (same stored file as OZ26826-003) linked to the order\'s Drawings & mapping (and OZ26826-003 if missing); (2) every BOM Rev 3 mark mapped to RDSS/ASSAM/22 (library line list respected) and the OZ26826-003 part drawings CB/CEE-000538/PD … linked to the same marks; (3) item master To verify CB-0444 A2 KIT pipe 20 NB, CB-0875 L1 RD 16, CB-0878 / CB-0879 L1 KIT Flat 50x6 – standard kg/m (pipe by IS 1239 class, else "class to confirm"), placeholder removed, verified, draft BOM lines re-weighed. Undo restores all.';

const PO_KEY = 'OZ26826003';
const NEW_PO = 'PO AWAITED – ADV-33SETS';
const DRAWING = 'RDSS/ASSAM/22';
const DRAWING_KEY = 'RDSSASSAM22';
const PD_KEY_PREFIX = 'CBCEE000538PD';
const BRIEF_MARKS = ['A1', 'A2', 'A3', 'A1-KIT', 'A1-KIT2', 'K1', 'B1', 'B2', 'B3', 'M1', 'M2', 'G-1', 'G-1 KIT-2', 'G-1 KIT-3', 'L1', 'L1 KIT-1', 'L1 KIT-2', 'A2 KIT'];
const ITEMS: { code: string; brief: string }[] = [
  { code: 'CB-0444', brief: 'A2 KIT – Ø20 NB pipe × 60 mm' },
  { code: 'CB-0875', brief: 'L1 – Ø16 round × 450 mm' },
  { code: 'CB-0878', brief: 'L1 KIT-1 – Flat 50x6 × 150 mm' },
  { code: 'CB-0879', brief: 'L1 KIT-2 – Flat 50x6 × 50 mm' },
];
/** Section master kg/m values that are placeholders, not a weight (Puja: "remove the placeholder 1.0"). */
const PLACEHOLDER_KGM = [0, 1];

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
const key = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const mk = (s: unknown) => String(s ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
const r3 = (n: number) => Math.round(n * 1000 + 1e-7) / 1000;
const HINT_KEYS = ['Drawing', 'drawing', 'Drawing No', 'Drawing no', 'drawingNo', 'fixDrawingNo'];

export async function runOrder29Drawings(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);

  // ---------------------------------------------------------------- orders + BOMs
  const [o1] = await q(`SELECT id, po_number, docket_no FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') = $1 ORDER BY id LIMIT 1`, PO_KEY);
  const [o2] = await q(`SELECT id, po_number, docket_no FROM orders WHERE po_number = $1 OR (upper(po_number) LIKE 'PO AWAITED%' AND upper(po_number) LIKE '%ADV-33SETS%') ORDER BY id LIMIT 1`, NEW_PO);
  if (!o2) throw new Error(`Order "${NEW_PO}" not found.`);
  const o2Id = Number(o2.id);
  const o1Id = o1 ? Number(o1.id) : null;
  const latest = async (orderId: number) => {
    const [u] = await q(`SELECT id, status, file_name, row_count, created_at FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, orderId);
    const pieces = u ? await q(`SELECT * FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`, u.id) : [];
    return { u: u ?? null, pieces };
  };
  const b2 = await latest(o2Id);
  const b1 = o1Id ? await latest(o1Id) : { u: null, pieces: [] as Row[] };
  if (!b2.u) throw new Error(`${NEW_PO} has no BOM.`);
  const flags: Row[] = [];
  if (!o1) flags.push({ step: '–', flag: 'Order OZ26826-003 not found – its drawings cannot be linked' });

  // ---------------------------------------------------------------- 0. diagnosis
  const diag: Row[] = [];
  const { loadMapping } = await import('@/modules/drawingmap/server/load');
  const { currentUpload } = await import('@/modules/bom/server/query');
  const tryIt = async (what: string, orderId: number, fn: () => Promise<unknown>, describe: (v: unknown) => string) => {
    const t0 = Date.now();
    try {
      const v = await fn();
      diag.push({ order: orderId === o2Id ? NEW_PO : 'OZ26826-003', check: what, result: 'OK', ms: Date.now() - t0, detail: describe(v) });
    } catch (e) {
      const err = e as Error;
      diag.push({ order: orderId === o2Id ? NEW_PO : 'OZ26826-003', check: what, result: 'ERROR', ms: Date.now() - t0, detail: `${err?.name ?? 'Error'}: ${err?.message ?? String(e)}`.slice(0, 1500), stack: String(err?.stack ?? '').split('\n').slice(1, 6).join(' | ').slice(0, 1500) });
    }
  };
  const mapDescr = (v: unknown) => {
    const m = v as { bomUploadId: number | null; totals: Record<string, number> };
    return `BOM upload #${m.bomUploadId ?? '–'}; ${JSON.stringify(m.totals)}`;
  };
  for (const id of [o2Id, ...(o1Id ? [o1Id] : [])]) {
    await tryIt('Drawings & mapping – loadMapping (without PO-document sync)', id, () => loadMapping(id, { sync: false }), mapDescr);
    await tryIt('Drawings & mapping – loadMapping (as the tab: with PO-document sync)', id, () => loadMapping(id), mapDescr);
    await tryIt('BOM tab – currentUpload', id, () => currentUpload(id), (v) => {
      const u = v as { id: number; status: string; flagged: number; fileName: string } | null;
      return u ? `upload #${u.id} ${u.status} · ${u.flagged} row(s) with issues · ${u.fileName}` : 'no BOM';
    });
  }
  // Size of what the tab sends to the browser (a very large answer can fail on the way).
  try {
    const m = await loadMapping(o2Id, { sync: false });
    diag.push({ order: NEW_PO, check: 'Mapping answer size', result: 'OK', ms: 0, detail: `${Math.round(JSON.stringify(m).length / 1024)} kB, ${m.rows.length} rows` });
  } catch {
    /* reported above */
  }

  // What "✓ Correct BOM" needs on the order's latest BOM.
  const bomNeeds: Row[] = [];
  const flagged = b2.pieces.filter((p) => p.flag_mark_length || p.flag_blank_qty || p.flag_kgm || p.flag_fractional_sets || p.flag_section);
  bomNeeds.push({ check: 'Latest BOM of the order', value: `upload #${b2.u.id} – ${b2.u.file_name} – status ${b2.u.status} (${b2.pieces.length} lines)` });
  bomNeeds.push({ check: 'Button shows when', value: 'latest BOM not yet ✓ Correct; login Admin / Management / Office (User, Execution) / Factory (Satya) – before this fix only Admin, Management or a plain "User" login saw it' });
  bomNeeds.push({ check: 'Rows with issues', value: flagged.length ? `${flagged.length}: ${flagged.map((p) => `${p.mark_no} (${p.issues ?? 'flag'})`).join('; ')} – Confirm then needs an Admin with an override note (or fix the rows)` : 'none – anyone with the button can confirm' });
  bomNeeds.push({ check: 'Where', value: `Orders › ${NEW_PO} › Documents › BOM › "Correct BOM" button (top right of the BOM box, next to "Upload new version")` });

  // ---------------------------------------------------------------- 1. approved drawing file
  const apprFiles = await q(
    `SELECT id, order_id, drawing_no, revision, sheet, marks, file_name, s3_key, mime_type, size_bytes, status, source, approved_drawing_id, created_at FROM drawing_files
     WHERE kind = 'APPROVED' AND regexp_replace(upper(drawing_no), '[^A-Z0-9]', '', 'g') = $1 ORDER BY (status = 'CURRENT') DESC, id DESC`,
    DRAWING_KEY,
  );
  let srcFile: Row | null = apprFiles.find((f) => f.status === 'CURRENT' && o1Id !== null && Number(f.order_id) === o1Id) ?? apprFiles.find((f) => f.status === 'CURRENT' && f.order_id == null) ?? apprFiles.find((f) => f.status === 'CURRENT') ?? null;
  // Not stored as an approved drawing file: search every stored file of the app by name (coordinator 09-12-2026 –
  // RDSS/ASSAM/22 is not in the library): order / PO documents, drawing files of any kind, approval register, drawing
  // captures / AI reads, item BOMs, BOM uploads, Drive store. Mail attachments stay in the mail archive (MySQL, not
  // reachable from the app) – only what was saved into the app can be found.
  const dockets = await q<{ id: number; no: string }>(`SELECT id, docket_no_qtn_no AS no FROM "docket-party-name" WHERE upper(docket_no_qtn_no) IN ('CEE-000538', 'CEE-000542') OR id IN (SELECT docket_id FROM orders WHERE id = ANY($1::int[]))`, [o2Id, ...(o1Id ? [o1Id] : [])]).catch(() => []);
  const found = await searchStoredFiles(q, ['%RDSS%', '%ASSAM%', '%CPL0000108%', '%CPL 0000108%'], [o2Id, ...(o1Id ? [o1Id] : [])], dockets.map((d) => Number(d.id)));
  const pick = srcFile ? null : pickDrawingFile(found);
  if (!srcFile && pick) {
    const { parseDrawingFileName } = await import('@/lib/drawingmap/mapping');
    const p = parseDrawingFileName(String(pick.file_name), [DRAWING]);
    srcFile = { id: `${pick.table}#${pick.id}`, order_id: pick.order_id ?? null, drawing_no: DRAWING, revision: p.revision ?? '0', sheet: p.sheet ?? null, marks: null, file_name: pick.file_name, s3_key: pick.s3_key, mime_type: pick.mime_type ?? null, size_bytes: pick.size_bytes ?? null, approved_drawing_id: null, status: 'CURRENT', fromSearch: true };
  }
  const searchSheet: Row[] = found.map((f) => ({ table: f.table, id: f.id, name: f.file_name, order: f.order_id ?? '–', docket: f.docket_id ?? '–', kind: f.kind ?? '–', stored_file: f.s3_key ? 'yes' : 'no', picked: pick && pick.table === f.table && pick.id === f.id ? 'USED as RDSS/ASSAM/22' : '' }));
  if (!apprFiles.length && !pick)
    flags.push({ step: '1', flag: `Approved drawing ${DRAWING} NOT FOUND anywhere in the app (approved drawing files, order / PO documents, approval register, drawing captures, item BOMs, BOM uploads, Drive store – searched "RDSS", "ASSAM", "CPL0000108"). Upload it once: Orders › OZ26826-003 › Documents › Drawings & mapping › Full mapping › "Upload drawing" (kind Approved, drawing no. ${DRAWING}), or Admin › Approved Drawing Library; then run this job again – the rest is done now.` });
  const attach: Row[] = [];
  const attachPlan: { orderId: number; po: string }[] = [];
  for (const [id, po] of [[o2Id, NEW_PO], ...(o1Id ? [[o1Id, 'OZ26826-003']] : [])] as [number, string][]) {
    const own = apprFiles.filter((f) => Number(f.order_id) === id && f.status === 'CURRENT');
    if (own.length) attach.push({ order: po, action: 'already linked', file: own.map((f) => `#${f.id} ${f.drawing_no} Rev ${f.revision} (${f.file_name})`).join('; ') });
    else if (srcFile) {
      attach.push({ order: po, action: ctx.apply ? 'linked' : 'to link', file: `same stored file as #${srcFile.id} ${srcFile.drawing_no} Rev ${srcFile.revision} (${srcFile.file_name}, order ${srcFile.order_id ?? 'library'})`, s3_key: srcFile.s3_key });
      attachPlan.push({ orderId: id, po });
    } else attach.push({ order: po, action: 'NOT POSSIBLE – file not found', file: `upload ${DRAWING} once: Orders › OZ26826-003 › Documents › Drawings & mapping › Full mapping › Upload drawing (kind Approved), then run this job again` });
  }
  const [lib] = await q(`SELECT id, drawing_no, revision, status FROM approved_drawings WHERE regexp_replace(upper(drawing_no), '[^A-Z0-9]', '', 'g') = $1 ORDER BY (status = 'APPROVED') DESC, id DESC LIMIT 1`, DRAWING_KEY);
  const libMarks = lib ? (await q<{ m: string }>(`SELECT DISTINCT upper(btrim(mark_no)) AS m FROM approved_drawing_lines WHERE drawing_id = $1 AND mark_no IS NOT NULL`, lib.id)).map((x) => x.m) : [];
  const libHasLines = libMarks.length > 0;
  const libSet = new Set(libMarks.map(mk));
  // Library row: only with input library=create AND a stored file (never a row without its sheet). Without a line
  // list the item mapping then says "mark not on RDSS/ASSAM/22" (blocking) until the lines are entered from the sheet.
  const wantLib = String(ctx.input?.library ?? '').toLowerCase() === 'create';
  const libPlan = !lib && wantLib && srcFile ? { revision: String(srcFile.revision ?? '0') } : null;
  if (!lib && wantLib && !srcFile) flags.push({ step: '1', flag: `library=create asked but no ${DRAWING} file was found – no library row made (never a row without its sheet)` });
  attach.push({
    order: 'Approved Drawing Library',
    action: lib ? `row #${lib.id} ${lib.drawing_no} Rev ${lib.revision} (${lib.status})` : libPlan ? `${ctx.apply ? 'created' : 'to create'}: ${DRAWING} Rev ${libPlan.revision}, APPROVED, sheet = the stored file` : 'not in the library (0 rows) – not created (input library=create to create it once the file is found)',
    file: lib
      ? libHasLines ? `${libMarks.length} marks on its line list: ${libMarks.join(', ')}` : 'NO line list – the mapping blocks every mark ("mark not on the drawing") until the lines are entered from the sheet'
      : libPlan ? 'NO line list yet – enter mark / section / length / qty per set from the sheet (Approved Drawing Library › RDSS/ASSAM/22), else every mark shows "mark not on the drawing"' : 'marks linked to the order-level approved drawing (mark not checked against it)',
  });
  const holdSheet: Row[] = [
    { condition: '1. BOM line drawing no. = RDSS/ASSAM/22 (Drawing value of the line)', now: 'set by this job (step 2, see sheet "2 Marks")', clears: 'needed' },
    { condition: '2. RDSS/ASSAM/22 is an APPROVED row of the Approved Drawing Library (same spelling)', now: lib ? `yes (#${lib.id}, ${lib.status})` : libPlan ? 'created by this job (library=create)' : 'NO – 0 rows', clears: 'needed – without it every route stays "Drawing missing – link the approved drawing for this mark"' },
    { condition: '3. Hole / notch / bend / weld details of each mark entered from the sheet (drawing features; "none" for a plain cut piece)', now: 'not checked here – none known for RDSS/ASSAM/22', clears: 'then "Drawing detail missing – enter from approved drawing" goes and the drawing route is used' },
    { condition: '4. The library line of the mark carries the BOM section (or an approved substitution)', now: libHasLines ? 'line list present' : 'no line list', clears: 'else a section hold' },
    { condition: 'Alternative', now: 'route edited by hand per mark (Daily plan / order › route) or a planning-register route', clears: 'route used without the drawing (flagged)' },
  ];

  // ---------------------------------------------------------------- 2. marks → approved drawing, part drawings
  const o2Marks = new Map(b2.pieces.map((p) => [mk(p.mark_no), p]));
  const marksSheet: Row[] = [];
  const setHint: { id: number; mark: string; old: string | null; raw: Record<string, unknown> }[] = [];
  for (const p of b2.pieces) {
    const raw = (p.raw ?? {}) as Record<string, unknown>;
    const cur = HINT_KEYS.map((k) => raw[k]).find((v) => typeof v === 'string' && v.trim()) as string | undefined;
    const m = mk(p.mark_no);
    let action: string;
    if (cur && key(cur) === DRAWING_KEY) action = 'already on RDSS/ASSAM/22';
    else if (libHasLines && !libSet.has(m)) action = `NOT SET – mark ${m} is not on the library line list of ${DRAWING}; stays linked to the drawing at order level (not checked)${cur ? `; BOM line drawing now "${cur}"` : ''}`;
    else {
      action = cur ? `drawing "${cur}" → ${DRAWING}` : `→ ${DRAWING}`;
      setHint.push({ id: Number(p.id), mark: m, old: cur ?? null, raw });
    }
    marksSheet.push({ mark: p.mark_no, section: p.section, length_mm: p.length_mm, qty_per_set: num(p.qty_per_set), approved_drawing: action });
  }
  const missingBrief = BRIEF_MARKS.filter((m) => !o2Marks.has(mk(m)));
  const extraBom = [...o2Marks.keys()].filter((m) => !BRIEF_MARKS.map(mk).includes(m));
  if (missingBrief.length) flags.push({ step: '2', flag: `Brief marks NOT on BOM upload #${b2.u.id}: ${missingBrief.join(', ')}` });
  if (extraBom.length) flags.push({ step: '2', flag: `BOM marks not in the brief list (mapped as well): ${extraBom.join(', ')}` });

  const pdFiles = o1Id
    ? await q(
        `SELECT * FROM drawing_files WHERE order_id = $1 AND kind = 'PRODUCTION' AND status = 'CURRENT' AND regexp_replace(upper(drawing_no), '[^A-Z0-9]', '', 'g') LIKE $2 ORDER BY id`,
        o1Id,
        `${PD_KEY_PREFIX}%`,
      )
    : [];
  const o2Prod = await q(`SELECT id, drawing_no, revision, sheet, marks, s3_key, source FROM drawing_files WHERE order_id = $1 AND kind = 'PRODUCTION' AND status = 'CURRENT' ORDER BY id`, o2Id);
  const o2S3 = new Set(o2Prod.map((f) => String(f.s3_key)));
  const pdSheet: Row[] = [];
  const pdPlan: Row[] = [];
  const pdByMark = new Map<string, string[]>();
  for (const f of pdFiles) {
    const marks = String(f.marks ?? '').split(',').map(mk).filter(Boolean);
    const hit = marks.filter((m) => o2Marks.has(m));
    const label = `${f.drawing_no} Rev ${f.revision}${f.sheet ? ` sheet ${f.sheet}` : ''}`;
    let action: string;
    if (o2S3.has(String(f.s3_key))) action = 'already linked to this order';
    else if (marks.length && !hit.length) action = `not linked – its marks (${marks.join(', ')}) are not on this order's BOM`;
    else {
      action = ctx.apply ? 'linked' : 'to link';
      pdPlan.push(f);
    }
    for (const m of marks.length ? hit : []) pdByMark.set(m, [...(pdByMark.get(m) ?? []), label]);
    pdSheet.push({ part_drawing: label, file: `#${f.id} ${f.file_name}`, marks: marks.join(', ') || '(whole drawing)', on_this_order: hit.join(', ') || '–', action });
  }
  if (o1Id && !pdFiles.length) flags.push({ step: '2', flag: 'No CB/CEE-000538/PD part drawing (drawing_files, Production, current) found on OZ26826-003' });
  const gd = o1Id ? await q<{ n: number }>(`SELECT count(*)::int AS n FROM generated_drawings WHERE order_id = $1 AND kind = 'PART' AND status <> 'SUPERSEDED'`, o1Id).catch(() => [{ n: 0 }]) : [{ n: 0 }];
  if (Number(gd[0]?.n)) flags.push({ step: '2', flag: `${gd[0].n} drawing-capture part drawing(s) of OZ26826-003 (generated_drawings) are not copied – they belong to that order's drawing capture` });
  const ownByMark = new Map<string, string[]>();
  for (const f of o2Prod) for (const m of String(f.marks ?? '').split(',').map(mk).filter(Boolean)) ownByMark.set(m, [...(ownByMark.get(m) ?? []), `${f.drawing_no} Rev ${f.revision}${f.sheet ? ` sheet ${f.sheet}` : ''}`]);
  for (const r of marksSheet) {
    const m = mk(r.mark);
    r.part_drawing_from_OZ26826_003 = (pdByMark.get(m) ?? []).join('; ') || '–';
    r.own_part_drawing_already = (ownByMark.get(m) ?? []).join('; ') || '–';
    if (!pdByMark.get(m) && !ownByMark.get(m)) r.match = 'NO PART DRAWING – generate it (order › Drawings & mapping › Generate missing production drawings)';
    else r.match = 'OK';
  }

  // ---------------------------------------------------------------- 3. item master To verify
  const items = await q(`SELECT * FROM item_master_std WHERE item_code = ANY($1::text[]) ORDER BY item_code`, ITEMS.map((i) => i.code));
  const itemSheet: Row[] = [];
  const bomWtSheet: Row[] = [];
  const secUpd = new Map<string, { id: number | null; key: string; old: number | null; kg: number; basis: string; label: string; family: string }>();
  const itemUpd: { id: number; code: string; oldStatus: string; oldKey: string | null; newKey: string | null }[] = [];
  const pieceUpd: { id: number; uploadId: number; po: string; mark: string; oldKgm: number | null; kg: number; unit: number | null; total: number | null; oldUnit: number | null; oldTotal: number | null; basis: string }[] = [];
  const sm = await q(`SELECT id, section_key, label, kg_per_m, section_type, std_basis, kg_locked FROM section_master`);
  const smByKey = new Map(sm.map((s) => [String(s.section_key).toUpperCase(), s]));
  const uploads = [
    { po: NEW_PO, u: b2.u, pieces: b2.pieces },
    ...(b1.u ? [{ po: 'OZ26826-003', u: b1.u, pieces: b1.pieces }] : []),
  ];
  for (const it of ITEMS) {
    const row = items.find((x) => x.item_code === it.code);
    if (!row) {
      itemSheet.push({ item: it.code, brief: it.brief, result: 'NOT FOUND in the item master' });
      continue;
    }
    const len = num(row.length_mm);
    const matches = uploads.flatMap((x) => x.pieces.filter((p) => mk(p.mark_no) === mk(row.mark_no) && (len === null || Number(p.length_mm) === Math.round(len))).map((p) => ({ ...x, p })));
    const texts = [row.rm_type, row.section_label, row.description, ...((row.descriptions as string[] | null) ?? []), ...matches.flatMap((m) => [m.p.section as string, m.p.description as string])].map((t) => (t == null ? null : String(t)));
    const std = itemStandardKgm(row.section_key as string | null, texts);
    const oldKgm = num(row.std_kg_per_m);
    const smRow = std.key ? smByKey.get(std.key) : undefined;
    const smKg = smRow ? Number(smRow.kg_per_m) : null;
    const oldUnit = num(row.std_unit_wt_kg);
    let result: string;
    if (std.kgPerM === null) {
      result = `NOT CHANGED – ${std.flag}`;
      flags.push({ step: '3', flag: `${it.code} ${row.mark_no}: ${std.flag}` });
    } else {
      const pipe = std.key?.startsWith('PIPE');
      if (smRow && smKg !== null && Math.abs(smKg - std.kgPerM) > 0.0005) {
        if (pipe && !PLACEHOLDER_KGM.includes(smKg)) {
          flags.push({ step: '3', flag: `${it.code}: section master ${std.key} = ${smKg} kg/m (not a placeholder) vs IS 1239 ${std.pipeClass?.toLowerCase()} ${std.kgPerM} – section master NOT changed (class is not in the key; confirm)` });
        } else secUpd.set(std.key!, { id: Number(smRow.id), key: std.key!, old: smKg, kg: std.kgPerM, basis: std.basis, label: String(smRow.label), family: '' });
      } else if (!smRow) secUpd.set(std.key!, { id: null, key: std.key!, old: null, kg: std.kgPerM, basis: std.basis, label: String(row.section_label ?? std.key), family: pipe ? 'PIPE' : std.key!.startsWith('RB') ? 'ROUND' : std.key!.startsWith('FLAT') ? 'FLAT' : '' });
      if (row.status !== 'ACTIVE' || String(row.section_key ?? '').toUpperCase() !== std.key) itemUpd.push({ id: Number(row.id), code: it.code, oldStatus: String(row.status), oldKey: (row.section_key as string | null) ?? null, newKey: std.key });
      result = `kg/m ${oldKgm ?? '–'} → ${std.kgPerM} (${std.basis}); status ${row.status} → ACTIVE (verified)`;
      for (const m of matches) {
        const was = num(m.p.kg_per_m);
        const w = pieceWeights(std.kgPerM, num(m.p.length_mm), num(m.p.total_qty));
        const same = was !== null && Math.abs(was - std.kgPerM) <= 0.0005 && num(m.p.unit_wt_kg) === w.unitWtKg;
        const locked = m.u.status === 'CORRECT';
        bomWtSheet.push({
          order: m.po, bom_upload: `#${m.u.id} (${m.u.status})`, mark: m.p.mark_no, section: m.p.section, length_mm: m.p.length_mm, total_qty: num(m.p.total_qty),
          old_kg_per_m: was, new_kg_per_m: std.kgPerM, old_kg_per_pc: num(m.p.unit_wt_kg), new_kg_per_pc: w.unitWtKg, old_total_kg: num(m.p.total_wt_kg), new_total_kg: w.totalWtKg,
          action: same ? 'already standard' : locked ? 'NOT CHANGED – this BOM is already ✓ Correct (reopen it first)' : ctx.apply ? 'changed' : 'to change',
        });
        if (!same && !locked) pieceUpd.push({ id: Number(m.p.id), uploadId: Number(m.u.id), po: m.po, mark: String(m.p.mark_no), oldKgm: was, kg: std.kgPerM, unit: w.unitWtKg, total: w.totalWtKg, oldUnit: num(m.p.unit_wt_kg), oldTotal: num(m.p.total_wt_kg), basis: std.basis });
      }
      if (!matches.length) flags.push({ step: '3', flag: `${it.code} ${row.mark_no} × ${len ?? '–'} mm: no line of the same mark + length on the latest BOM of either order` });
    }
    const newUnit = std.kgPerM !== null && len ? r3((std.kgPerM * len) / 1000) : null;
    itemSheet.push({
      item: it.code, brief: it.brief, mark: row.mark_no, section: [row.rm_type, row.section_label].filter(Boolean).join(' '), section_key: `${row.section_key ?? '–'}${std.key && std.key !== row.section_key ? ` → ${std.key}` : ''}`,
      length_mm: len, status: row.status, old_kg_per_m: oldKgm, new_kg_per_m: std.kgPerM ?? '–', old_kg_per_pc: oldUnit, new_kg_per_pc: newUnit ?? '–', basis: std.basis, result,
    });
  }
  const secSheet: Row[] = [...secUpd.values()].map((s) => ({ section_key: s.key, row: s.id ? `#${s.id}` : 'new row', old_kg_per_m: s.old ?? '–', new_kg_per_m: s.kg, basis: s.basis, note: s.id ? 'placeholder / wrong kg/m replaced – used by every order with this section' : 'added (standard weight, locked)' }));

  const summary: Row[] = [
    { item: ctx.apply ? 'APPLIED' : 'DRY RUN – nothing written', value: `${NEW_PO} (#${o2Id}), BOM upload #${b2.u.id} (${b2.u.status}); OZ26826-003 ${o1Id ? `#${o1Id}` : 'not found'}` },
    { item: 'Diagnosis', value: diag.filter((d) => d.result === 'ERROR').map((d) => `${d.order} – ${d.check}: ${d.detail}`).join(' || ') || `no server error loading the tabs (slowest ${Math.max(0, ...diag.map((d) => Number(d.ms)))} ms) – the endless "Loading…" was a call failing on the way (the tab now shows the reason + Retry)` },
    { item: '1. Approved drawing', value: attach.map((a) => `${a.order}: ${a.action}`).join('; ') },
    { item: '2. Marks → RDSS/ASSAM/22', value: `${setHint.length} of ${b2.pieces.length} BOM line(s) to set; brief marks missing on the BOM: ${missingBrief.join(', ') || 'none'}` },
    { item: '2. Part drawings from OZ26826-003', value: `${pdPlan.length} file(s) to link; marks with no part drawing: ${marksSheet.filter((r) => r.match !== 'OK').map((r) => r.mark).join(', ') || 'none'}` },
    { item: '3. Item master', value: itemSheet.map((r) => `${r.item}: ${r.result}`).join(' | ') },
    { item: '5. ✓ Correct BOM', value: bomNeeds.map((b) => `${b.check}: ${b.value}`).join(' | ') },
  ];
  summary.splice(3, 0, { item: '1. File search', value: srcFile ? `${DRAWING}: ${srcFile.fromSearch ? `found by name – ${srcFile.file_name} (${srcFile.id})` : `approved drawing file #${srcFile.id}`}` : `${DRAWING} NOT FOUND anywhere in the app – upload it on Orders › OZ26826-003 › Documents › Drawings & mapping › Full mapping › Upload drawing (kind Approved), then run again` });
  summary.push({ item: '"Drawing missing" hold on the marks', value: 'clears only when the BOM line names RDSS/ASSAM/22 AND it is an APPROVED Approved Drawing Library row AND each mark has its hole / notch details from the sheet – see sheet "Drawing missing hold"' });
  const report: JobReport = { Summary: summary, Diagnosis: diag, 'Correct BOM needs': bomNeeds, '1 Approved drawing': attach, '1 File search': searchSheet, 'Drawing missing hold': holdSheet, '2 Marks': marksSheet, '2 Part drawings': pdSheet, '3 Items': itemSheet, '3 Section master': secSheet, '3 BOM weights': bomWtSheet, Flags: flags };
  if (!ctx.apply || !user) return report;

  // ---------------------------------------------------------------- apply
  const by = user.name;
  const log = (tx: import('@prisma/client').Prisma.TransactionClient, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
    tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue: oldValue == null ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue).slice(0, 4000), newValue: (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)).slice(0, 5000), userId: user.id, userName: by } });
  const applied: Row[] = [];
  const { recheckUpload } = await import('@/modules/bom/server/mutations');
  const orderParty = libPlan ? (await prisma.order.findUnique({ where: { id: o2Id }, select: { endClient: true, client: true, state: true } })) : null;
  await prisma.$transaction(
    async (tx) => {
      // 1a. library row + its sheet (input library=create, file found) – no line list (entered from the sheet).
      if (libPlan && srcFile) {
        const [d] = await tx.$queryRawUnsafe<{ id: number }[]>(
          `INSERT INTO approved_drawings (utility, state, item_type, drawing_no, revision, status, remarks, created_by_id, created_by_name, created_at, updated_at)
           VALUES ($1, $2, 'DTR fencing', $3, $4, 'APPROVED', $5, $6, $7, now(), now()) RETURNING id`,
          String(orderParty?.endClient || orderParty?.client || '–'), orderParty?.state ?? 'Assam', DRAWING, libPlan.revision,
          `Approved drawing of OZ26826-003 / PO AWAITED – ADV-33SETS (DTR fencing, BOM CPL0000108); sheet = ${srcFile.file_name}. Line list (marks, sections, lengths, qty per set) and hole / notch details TO BE ENTERED from the sheet (Puja 09-12-2026).`,
          user.id, by,
        );
        await log(tx, 'approved_drawings', Number(d.id), 'ALL_FIELDS', 'NONE (New Record)', { drawingNo: DRAWING, revision: libPlan.revision, status: 'APPROVED', sheet: srcFile.file_name, s3Key: srcFile.s3_key });
        const [n] = await tx.$queryRawUnsafe<{ id: number }[]>(
          `INSERT INTO drawing_files (kind, order_id, approved_drawing_id, drawing_no, revision, sheet, file_name, s3_key, mime_type, size_bytes, status, source, uploaded_by_id, uploaded_by_name, created_at)
           VALUES ('APPROVED', NULL, $1, $2, $3, $4, $5, $6, $7, $8, 'CURRENT', 'UPLOAD', $9, $10, now()) RETURNING id`,
          Number(d.id), DRAWING, libPlan.revision, srcFile.sheet ?? null, srcFile.file_name, srcFile.s3_key, srcFile.mime_type ?? null, srcFile.size_bytes ?? null, user.id, by,
        );
        await log(tx, 'drawing_files', Number(n.id), 'ALL_FIELDS', 'NONE (New Record)', { kind: 'APPROVED', library: Number(d.id), drawingNo: DRAWING, sameFileAs: srcFile.id });
        applied.push({ step: '1', result: `Approved Drawing Library: ${DRAWING} Rev ${libPlan.revision} created (#${d.id}) with its sheet (file row #${n.id}) – enter its line list and hole details from the sheet` });
      }
      // 1. approved drawing rows (same stored file).
      for (const a of attachPlan) {
        const f = srcFile!;
        const [n] = await tx.$queryRawUnsafe<{ id: number }[]>(
          `INSERT INTO drawing_files (kind, order_id, approved_drawing_id, drawing_no, revision, sheet, marks, file_name, s3_key, mime_type, size_bytes, status, source, uploaded_by_id, uploaded_by_name, created_at)
           VALUES ('APPROVED', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'CURRENT', 'UPLOAD', $11, $12, now()) RETURNING id`,
          a.orderId, f.approved_drawing_id ?? null, f.drawing_no, f.revision, f.sheet ?? null, f.marks ?? null, f.file_name, f.s3_key, f.mime_type ?? null, f.size_bytes ?? null, user.id, by,
        );
        await log(tx, 'drawing_files', Number(n.id), 'ALL_FIELDS', 'NONE (New Record)', { kind: 'APPROVED', orderId: a.orderId, drawingNo: f.drawing_no, revision: f.revision, sameFileAs: Number(f.id), s3Key: f.s3_key, why: `Linked to ${a.po} (Puja 09-12-2026) – same stored file, not re-uploaded` });
        applied.push({ step: '1', result: `${a.po}: ${f.drawing_no} Rev ${f.revision} linked (file row #${n.id}, same file as #${f.id})` });
      }
      // 2a. BOM line drawing no.
      for (const h of setHint) {
        const raw = { ...h.raw, Drawing: DRAWING, ...(h.old && key(h.old) !== DRAWING_KEY ? { drawingBefore: h.old } : {}), drawingSetBy: `ORDER29_DRAWINGS_0912 (Puja 09-12-2026)` };
        await tx.$executeRawUnsafe(`UPDATE bom_pieces SET raw = $2::jsonb WHERE id = $1`, h.id, JSON.stringify(raw));
        await log(tx, 'bom_pieces', h.id, 'raw.Drawing', h.old, DRAWING);
      }
      if (setHint.length) applied.push({ step: '2', result: `${setHint.length} BOM line(s) of ${NEW_PO} → drawing ${DRAWING}: ${setHint.map((h) => h.mark).join(', ')}` });
      // 2b. part drawings of OZ26826-003 linked to this order (same files, same page map).
      for (const f of pdPlan) {
        const [n] = await tx.$queryRawUnsafe<{ id: number }[]>(
          `INSERT INTO drawing_files (kind, order_id, approved_drawing_id, drawing_no, basis_drawing_no, revision, sheet, marks, file_name, s3_key, mime_type, size_bytes, status, source, uploaded_by_id, uploaded_by_name, meta, created_at)
           VALUES ('PRODUCTION', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'CURRENT', $12, $13, $14, $15::jsonb, now()) RETURNING id`,
          o2Id, f.approved_drawing_id ?? null, f.drawing_no, f.basis_drawing_no ?? null, f.revision, f.sheet ?? null, f.marks ?? null, f.file_name, f.s3_key, f.mime_type ?? null, f.size_bytes ?? null, f.source ?? 'UPLOAD', user.id, by,
          JSON.stringify({ ...((f.meta as object | null) ?? {}), linkedFrom: { orderId: o1Id, fileId: Number(f.id), note: 'Same part drawing as OZ26826-003 (Puja 09-12-2026)' } }),
        );
        await log(tx, 'drawing_files', Number(n.id), 'ALL_FIELDS', 'NONE (New Record)', { kind: 'PRODUCTION', orderId: o2Id, drawingNo: f.drawing_no, revision: f.revision, marks: f.marks, sameFileAs: Number(f.id) });
        applied.push({ step: '2', result: `part drawing ${f.drawing_no} Rev ${f.revision}${f.sheet ? ` sheet ${f.sheet}` : ''} (${f.marks ?? 'whole drawing'}) linked (file row #${n.id})` });
      }
      // 3. section master, items, BOM line weights.
      for (const s of secUpd.values()) {
        if (s.id) {
          await tx.$executeRawUnsafe(`UPDATE section_master SET kg_per_m = $2, std_basis = $3, kg_locked = true, updated_at = now() WHERE id = $1`, s.id, s.kg, s.basis);
          await log(tx, 'section_master', s.id, 'kg_per_m', String(s.old), { kgPerM: s.kg, basis: s.basis, why: 'placeholder / wrong kg/m replaced by the standard (Puja 09-12-2026)' });
        } else {
          const [n] = await tx.$queryRawUnsafe<{ id: number }[]>(
            `INSERT INTO section_master (section_key, label, kg_per_m, approved, source, section_type, std_basis, kg_locked, is_raw_material, created_at, updated_at) VALUES ($1, $2, $3, true, $4, $5, $6, true, true, now(), now()) RETURNING id`,
            s.key, s.label, s.kg, by, s.family || null, s.basis,
          );
          await log(tx, 'section_master', Number(n.id), 'ALL_FIELDS', 'NONE (New Record)', { key: s.key, kgPerM: s.kg, basis: s.basis });
        }
        applied.push({ step: '3', result: `section master ${s.key}: ${s.old ?? 'new'} → ${s.kg} kg/m (${s.basis})` });
      }
      for (const i of itemUpd) {
        await tx.$executeRawUnsafe(`UPDATE item_master SET status = 'ACTIVE', section_key = coalesce($2, section_key), confirmed_by = $3, confirmed_at = now(), updated_at = now() WHERE id = $1`, i.id, i.newKey, by);
        await log(tx, 'item_master', i.id, 'status', i.oldStatus, { status: 'ACTIVE', sectionKey: i.newKey, oldSectionKey: i.oldKey, why: 'standard kg/m set (Puja 09-12-2026)' });
        applied.push({ step: '3', result: `${i.code}: ${i.oldStatus} → ACTIVE (verified)${i.oldKey !== i.newKey ? `, section key ${i.oldKey ?? '–'} → ${i.newKey}` : ''}` });
      }
      for (const p of pieceUpd) {
        await tx.$executeRawUnsafe(`UPDATE bom_pieces SET kg_per_m = $2, unit_wt_kg = $3, total_wt_kg = $4 WHERE id = $1`, p.id, p.kg, p.unit, p.total);
        await log(tx, 'bom_pieces', p.id, 'kg_per_m', JSON.stringify({ kgPerM: p.oldKgm, unitWtKg: p.oldUnit, totalWtKg: p.oldTotal }), { kgPerM: p.kg, unitWtKg: p.unit, totalWtKg: p.total, basis: p.basis });
        applied.push({ step: '3', result: `${p.po} ${p.mark}: ${p.oldKgm ?? '–'} → ${p.kg} kg/m, ${p.oldUnit ?? '–'} → ${p.unit} kg/pc, ${p.oldTotal ?? '–'} → ${p.total} kg` });
      }
      for (const uid of new Set(pieceUpd.map((p) => p.uploadId))) await recheckUpload(tx, uid);
    },
    { timeout: 120_000, maxWait: 15_000 },
  );

  // After: the mapping as the tab shows it.
  const after: Row[] = [];
  try {
    const m = await loadMapping(o2Id);
    for (const r of m.rows)
      after.push({
        mark: r.markNo, approved: r.approved ? `${r.approved.drawingNo}${r.approved.file ? ` (file Rev ${r.approved.file.revision})` : ' – file missing'}` : '–', part_drawing: r.production ? `${r.production.drawingNo} r${r.production.rev}` : '–',
        flags: r.flags.map((f) => f.text).join(' | ') || '–', matches: r.approved && r.production ? 'OK' : 'NO MATCH',
      });
  } catch (e) {
    after.push({ mark: '–', approved: `mapping still fails: ${(e as Error).message}` });
  }
  return { ...report, Applied: applied, 'Mapping after': after };
}

// ---------------------------------------------------------------- stored-file search

interface FoundFile {
  table: string;
  id: string;
  file_name: string;
  /** Every name / title / drawing no. of the row (the match is made on these). */
  text: string;
  s3_key: string | null;
  order_id: number | null;
  docket_id: number | null;
  kind: string | null;
  mime_type: string | null;
  size_bytes: number | null;
}
const SEARCH_TABLES = ['drawing_files', 'order_documents', 'approval_register', 'drawing_captures', 'drawing_ai_extracts', 'item_boms', 'bom_uploads', 'drive_file_store', 'assistant_attachments', 'legacy_file_downloads'];
const NAME_COLS = ['file_name', 'name', 'title', 'drawing_no', 'doc_no', 'original_name'];
const KEY_COLS = ['s3_key', 'file_s3_key', 'approved_copy_s3_key'];

/** Every stored file whose name / title / drawing no. matches a pattern (tables and columns found at run time). */
async function searchStoredFiles(q: <T = Row>(sql: string, ...a: unknown[]) => Promise<T[]>, patterns: string[], orderIds: number[], docketIds: number[]): Promise<FoundFile[]> {
  const out: FoundFile[] = [];
  for (const t of SEARCH_TABLES) {
    const cols = (await q<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, t).catch(() => [] as { c: string }[])).map((x) => x.c);
    if (!cols.length || !cols.includes('id')) continue;
    const names = NAME_COLS.filter((c) => cols.includes(c));
    if (!names.length) continue;
    const keyCol = KEY_COLS.find((c) => cols.includes(c)) ?? null;
    const opt = (c: string) => (cols.includes(c) ? `"${c}"` : 'NULL');
    const where = names.map((c) => `"${c}"::text ILIKE ANY($1::text[])`).join(' OR ');
    // Same orders / dockets: any drawing-like name too (a sheet saved under another name).
    const scope = [cols.includes('order_id') ? 'order_id = ANY($2::int[])' : null, cols.includes('docket_id') ? 'docket_id = ANY($3::int[])' : null].filter(Boolean).join(' OR ');
    const like = names.map((c) => `"${c}"::text ~* '(drawing|drg|dwg|approved|gtp)'`).join(' OR ');
    const rows = await q<Row>(
      `SELECT id::text AS id, coalesce(${names.map((c) => `"${c}"::text`).join(', ')}) AS file_name, concat_ws(' ', ${names.map((c) => `"${c}"::text`).join(', ')}) AS match_text, ${keyCol ? `"${keyCol}"` : 'NULL'}::text AS s3_key,
         ${opt('order_id')} AS order_id, ${opt('docket_id')} AS docket_id, ${cols.includes('kind') ? '"kind"' : cols.includes('doc_type') ? '"doc_type"' : 'NULL'}::text AS kind,
         ${opt('mime_type')} AS mime_type, ${opt('size_bytes')} AS size_bytes
       FROM "${t}" WHERE ((${where})${scope ? ` OR ((${scope}) AND (${like}))` : ''}) AND cardinality($2::int[]) >= 0 AND cardinality($3::int[]) >= 0 ORDER BY 1 DESC LIMIT 100`,
      patterns,
      orderIds,
      docketIds,
    ).catch(() => [] as Row[]);
    for (const r of rows)
      out.push({
        table: t, id: String(r.id), file_name: String(r.file_name ?? ''), text: String(r.match_text ?? ''), s3_key: (r.s3_key as string | null) ?? null, order_id: r.order_id == null ? null : Number(r.order_id),
        docket_id: r.docket_id == null ? null : Number(r.docket_id), kind: (r.kind as string | null) ?? null, mime_type: (r.mime_type as string | null) ?? null, size_bytes: r.size_bytes == null ? null : Number(r.size_bytes),
      });
  }
  return out;
}

/** The stored file to use as RDSS/ASSAM/22: its name must carry the drawing no.; drawing / PO documents first, PDFs first. */
export function pickDrawingFile<T extends { table: string; file_name: string; text: string; s3_key: string | null }>(found: T[]): T | null {
  const order = ['drawing_files', 'order_documents', 'approval_register', 'drawing_captures', 'drawing_ai_extracts', 'item_boms', 'drive_file_store', 'assistant_attachments', 'legacy_file_downloads'];
  const ok = found.filter((f) => f.s3_key && key(f.text).includes(DRAWING_KEY) && !/\.(xlsx?|csv)$/i.test(f.file_name) && order.includes(f.table));
  ok.sort((a, b) => order.indexOf(a.table) - order.indexOf(b.table) || (/\.pdf$/i.test(a.file_name) ? 0 : 1) - (/\.pdf$/i.test(b.file_name) ? 0 : 1));
  return ok[0] ?? null;
}
