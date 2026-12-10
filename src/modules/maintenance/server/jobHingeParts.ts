// Assam DTR fencing – 3 hinge parts missing from the BOM (Satya planning 65, mail 03-12-2026; Puja 09-12-2026).
// Orders: Tally order OZ26826-003 (docket CEE-000538, 100 sets after OZ26826_SPLIT_0912 – the hinge parts of those
// supplied sets are short supply) and the 33-set Badarpur order "PO AWAITED – ADV-33SETS" made by that split job.
// Current BOM = Rev 2 (latest bom_uploads row, 15 lines). Apply writes Rev 3 = a NEW bom_uploads row (DRAFT – Satya
// validates it with "✓ Correct BOM") holding every Rev 2 line unchanged + the 3 hinge parts; Rev 2 stays as history
// (the app always reads the latest upload of an order as its BOM – same as a re-uploaded BOM). Line validations of the
// unchanged Rev 2 lines are carried to their Rev 3 copies; the new lines wait in the approval queue. Then part
// drawings for the 3 marks (annexure format, unvalidated): values not on the approved sheet print TO BE CONFIRMED.
// Weights are standard (formula / section master), never the typed kg / pc. No indent, no production card.
import type { JobCtx, JobReport } from './jobTypes';
import { needUser } from './jobTypes';
import { addedPieceValues, bomDiff, kgPerSet, orderSets, standardKgm, typedWeightFlag, type AddPieceSpec } from '@/lib/bom/revisionAdd';

const PO_KEY = 'OZ26826003';
const NEW_PO = 'PO AWAITED – ADV-33SETS';
/** Set counts the split job wrote (checked against the BOM lines, never used in place of them). */
const EXPECT_SETS: Record<string, number> = { [PO_KEY]: 100, [NEW_PO]: 33 };
const REV2_LINES = 15;
const REV_NOTE = 'Rev 3 – hinge parts added (Satya planning 65, mail 03-12-2026)';
const GTP = 'RDSS/ASSAM/22';
const SHORT = 'Added later – short supply (not yet supplied)';
const HOLE = `Hinge hole Ø21–22 for the Ø20 hinge pin – TO CONFIRM (not dimensioned on approved GTP ${GTP})`;

export const HINGE_PARTS: AddPieceSpec[] = [
  { mark: 'A1-KIT2', member: 'Hinge pin / welded rod', use: 'welded to A1 post (gate hinge)', section: 'MS RD 20', lengthMm: 90, qtyPerSet: 2, typedKgPerPc: 0.222 },
  { mark: 'A1-KIT', member: 'Hinge washer', use: 'welded with A1 (for the hinge)', section: 'Flat 50x6', lengthMm: 50, qtyPerSet: 2, typedKgPerPc: 0.153, toConfirm: [HOLE] },
  {
    mark: 'K1',
    member: 'Hinge plate (kabja)',
    use: 'welded with V1 & H1 (gate)',
    section: 'Flat 50x6',
    lengthMm: 300,
    qtyPerSet: 2,
    typedKgPerPc: 0.708,
    remark: `Length TO CONFIRM BY PRODUCTION (Satya: 300 mm; not dimensioned on approved GTP ${GTP})`,
    toConfirm: [`Length 300 mm – TO CONFIRM BY PRODUCTION (Satya; not dimensioned on approved GTP ${GTP})`, HOLE],
  },
];
const MARKS = HINGE_PARTS.map((h) => h.mark);

type Row = Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const up = (s: unknown) => String(s ?? '').trim().toUpperCase();

export async function runHingeParts(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const { prisma } = await import('@/lib/prisma');
  const { sectionKeyWithMaster, sectionMasterIndex } = await import('@/lib/bom/parse');
  const { allRates } = await import('@/modules/costing/server/master');
  const { pickRate } = await import('@/lib/costing/calc');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);

  // ---------------------------------------------------------------- read
  const [o1] = await q(`SELECT id, po_number, docket_no FROM orders WHERE regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') = $1`, PO_KEY);
  if (!o1) throw new Error('Order OZ26826-003 not found.');
  const [o2] = await q(`SELECT id, po_number, docket_no FROM orders WHERE po_number = $1 OR (upper(po_number) LIKE 'PO AWAITED%' AND upper(po_number) LIKE '%ADV-33SETS%') ORDER BY id LIMIT 1`, NEW_PO);
  if (!o2) throw new Error(`Order "${NEW_PO}" not found – run OZ26826_SPLIT_0912 first.`);

  const masterRows = await prisma.sectionMaster.findMany({ select: { sectionKey: true, sectionType: true, kgPerM: true } });
  const idx = sectionMasterIndex(masterRows);
  const masterKgm = new Map(masterRows.map((m) => [m.sectionKey.toUpperCase(), m.kgPerM.toNumber()]));
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const tolPct = pickRate(await allRates(), 'BOM_CHECK', 'WT_TOL_PCT', today, false)?.value ?? null;

  // Standard weight per hinge part (same for both orders).
  const parts = HINGE_PARTS.map((h) => {
    const key = sectionKeyWithMaster(h.section, idx);
    const std = standardKgm(key, key ? (masterKgm.get(key) ?? null) : null);
    const unit = addedPieceValues(h, 1, std.kgPerM).unitWtKg;
    return { h, key, std, unit, typedFlag: typedWeightFlag(h.typedKgPerPc, unit, tolPct), inMaster: !!key && masterKgm.has(key) };
  });

  const orders = [o1, o2].map((o) => ({ o, key: Number(o.id) === Number(o1.id) ? PO_KEY : NEW_PO }));
  const plans: {
    orderId: number;
    po: string;
    short: boolean;
    upload: Row;
    pieces: Row[];
    sets: number;
    already: string[];
    template: Row | null;
    openCardLines: number;
  }[] = [];
  for (const { o, key } of orders) {
    const orderId = Number(o.id);
    const [upload] = await q(`SELECT * FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, orderId);
    if (!upload) throw new Error(`${o.po_number} has no BOM.`);
    const pieces = await q(`SELECT * FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`, upload.id);
    const sets = orderSets(pieces.map((p) => ({ sets: num(p.sets) }))) ?? 0;
    const already = pieces.filter((p) => MARKS.includes(up(p.mark_no))).map((p) => String(p.mark_no));
    const template = pieces.find((p) => up(p.mark_no) === 'A1') ?? pieces[0] ?? null;
    const [cl] = await q<{ n: number }>(
      `SELECT count(*)::int AS n FROM production_card_line WHERE status = 'OPEN' AND bom_line_id = ANY($1::int[])`,
      pieces.map((p) => Number(p.id)),
    ).catch(() => [{ n: -1 }]);
    plans.push({ orderId, po: String(o.po_number), short: key === PO_KEY, upload, pieces, sets, already, template, openCardLines: Number(cl?.n ?? 0) });
  }

  // ---------------------------------------------------------------- report
  const describe = (h: AddPieceSpec, short: boolean) => [`${h.member} – ${h.use}`, h.remark, short ? SHORT : null].filter(Boolean).join(' – ');
  const diffSheet: Row[] = [];
  const weightSheet: Row[] = [];
  const flags: Row[] = [];
  for (const p of plans) {
    const oldRows = p.pieces.map((x) => ({ mark: x.mark_no as string | null, section: x.section as string | null, lengthMm: x.length_mm == null ? null : Number(x.length_mm), qtyPerSet: num(x.qty_per_set) }));
    const newRows = [...oldRows, ...HINGE_PARTS.map((h) => ({ mark: h.mark, section: h.section, lengthMm: h.lengthMm, qtyPerSet: h.qtyPerSet }))];
    const d = bomDiff(oldRows, newRows);
    for (const a of d.added) {
      const pt = parts.find((x) => x.h.mark === a.mark)!;
      const v = addedPieceValues(pt.h, p.sets, pt.std.kgPerM);
      diffSheet.push({
        order: p.po, change: 'ADDED', mark: a.mark, section: pt.h.section, section_key: pt.key ?? '–', length_mm: pt.h.lengthMm, qty_per_set: v.qtyPerSet, sets: v.sets, total_qty: v.totalQty,
        kg_per_m: v.kgPerM ?? '–', kg_basis: pt.std.source, unit_wt_kg: v.unitWtKg ?? '–', total_wt_kg: v.totalWtKg ?? '–', description: describe(pt.h, p.short),
      });
    }
    diffSheet.push({ order: p.po, change: 'UNCHANGED', mark: `${d.unchanged} Rev 2 line(s) copied as they are`, section: '', section_key: '', length_mm: '', qty_per_set: '', sets: p.sets, total_qty: '', kg_per_m: '', kg_basis: '', unit_wt_kg: '', total_wt_kg: '', description: `Rev 2 = upload #${p.upload.id} (${p.upload.file_name}, ${p.upload.status}) – kept as history` });
    const rev2Set = kgPerSet(p.pieces.map((x) => ({ totalWtKg: num(x.total_wt_kg) || null, sets: num(x.sets) || null })));
    const addSet = r3(parts.reduce((s, x) => s + (x.unit ?? 0) * x.h.qtyPerSet, 0));
    weightSheet.push({ order: p.po, sets: p.sets, rev2_kg_per_set: rev2Set, hinge_parts_kg_per_set: addSet, rev3_kg_per_set: r3(rev2Set + addSet), rev2_order_kg: r3(rev2Set * p.sets), rev3_order_kg: r3((rev2Set + addSet) * p.sets), added_order_kg: r3(addSet * p.sets) });
    if (p.pieces.length !== REV2_LINES) flags.push({ order: p.po, mark: '–', flag: `Rev 2 has ${p.pieces.length} line(s), expected ${REV2_LINES} – check before apply` });
    if (p.sets !== EXPECT_SETS[p.short ? PO_KEY : NEW_PO]) flags.push({ order: p.po, mark: '–', flag: `BOM lines say ${p.sets} sets, the split job wrote ${EXPECT_SETS[p.short ? PO_KEY : NEW_PO]} – the BOM figure is used` });
    if (p.already.length) flags.push({ order: p.po, mark: p.already.join(', '), flag: 'Already on the current BOM – this order is skipped on apply' });
    if (p.short) flags.push({ order: p.po, mark: MARKS.join(', '), flag: `${SHORT}: the 100 sets were supplied without these parts` });
    if (p.openCardLines > 0) flags.push({ order: p.po, mark: '–', flag: `${p.openCardLines} open production card line(s) point at Rev 2 lines – re-plan from Rev 3 after Satya validates it` });
  }
  for (const x of parts) {
    if (x.typedFlag) flags.push({ order: 'both', mark: x.h.mark, flag: `${x.typedFlag} (standard ${x.h.section} × ${x.h.lengthMm} mm; section not changed)` });
    if (x.std.masterDiffPct !== null && x.std.masterDiffPct !== 0) flags.push({ order: 'both', mark: x.h.mark, flag: `Section master kg/m differs from the formula by ${x.std.masterDiffPct} % (${x.key}) – formula used` });
    if (!x.inMaster) flags.push({ order: 'both', mark: x.h.mark, flag: `Section ${x.key ?? x.h.section} not in the section master / RM list – add it before indenting (weight from the formula)` });
    if (!x.std.kgPerM) flags.push({ order: 'both', mark: x.h.mark, flag: 'No standard weight – cannot be costed' });
    for (const t of x.h.toConfirm ?? []) flags.push({ order: 'both', mark: x.h.mark, flag: t });
  }
  if (tolPct === null) flags.push({ order: 'both', mark: '–', flag: 'Costing Master BOM_CHECK WT_TOL_PCT not set – typed weights compared exactly' });

  const summary: Row[] = [
    { item: ctx.apply ? 'APPLIED' : 'DRY RUN – nothing written', value: `${plans.length} order(s), ${HINGE_PARTS.length} hinge parts each` },
    ...plans.map((p) => ({ item: `${p.po} (#${p.orderId})`, value: `Rev 2 = upload #${p.upload.id}, ${p.pieces.length} lines, ${p.sets} sets` })),
    { item: 'Rev 3', value: `${REV_NOTE}; new BOM upload (DRAFT – Satya validates), Rev 2 kept as history` },
    { item: 'Weight tolerance (BOM_CHECK WT_TOL_PCT)', value: tolPct ?? 'not set' },
    { item: 'Not done here', value: 'No indent, no production card (after Puja validates)' },
  ];
  const report: JobReport = { Summary: summary, 'BOM diff Rev 2 → Rev 3': diffSheet, 'Set weight': weightSheet, Flags: flags };
  if (!ctx.apply || !user) return report;

  // ---------------------------------------------------------------- apply
  const todo = plans.filter((p) => !p.already.length);
  if (!todo.length) throw new Error('The hinge parts are already on the BOM of both orders – this job has run.');
  if (parts.some((x) => !x.std.kgPerM)) throw new Error('A hinge part has no standard weight – see Flags.');
  const by = user.name;
  const { recheckUpload } = await import('@/modules/bom/server/mutations');
  const cols = async (t: string) => (await q<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, t)).map((x) => x.c);
  const upCols = (await cols('bom_uploads')).filter((c) => c !== 'id');
  const pcCols = (await cols('bom_pieces')).filter((c) => c !== 'id' && c !== 'upload_id');
  const pvCols = (await cols('part_validations')).filter((c) => c !== 'id' && c !== 'bom_upload_id' && c !== 'bom_piece_id' && c !== 'remark');
  const qi = (c: string) => `"${c}"`;
  const applied: Row[] = plans.filter((p) => p.already.length).map((p) => ({ order: p.po, step: 'BOM Rev 3', result: `skipped – ${p.already.join(', ')} already on the current BOM` }));

  for (const p of todo) {
    // Drawing hint of the new lines = the Rev 2 line they are welded to (A1), never a guessed drawing.
    const tr = (p.template?.raw ?? {}) as Record<string, unknown>;
    const hint: Record<string, unknown> = {};
    for (const k of ['Drawing', 'drawing', 'Drawing No', 'drawingNo', 'itemBomId', 'structure', 'fixDrawingNo']) if (tr[k] != null && tr[k] !== '') hint[k] = tr[k];
    if (tr.itemBomLineId && !hint.itemBomId) {
      const [l] = await q(`SELECT bom_id FROM item_bom_lines WHERE id = $1`, Number(tr.itemBomLineId)).catch(() => [] as Row[]);
      if (l) hint.itemBomId = Number(l.bom_id);
    }
    const maxRow = Math.max(0, ...p.pieces.map((x) => num(x.row_no)));
    const res = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe(`SELECT id FROM orders WHERE id = $1 FOR UPDATE`, p.orderId);
        const [cur] = await tx.$queryRawUnsafe<{ id: number }[]>(`SELECT id FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, p.orderId);
        if (Number(cur?.id) !== Number(p.upload.id)) throw new Error(`${p.po}: the BOM changed since the report (latest upload #${cur?.id}) – run the dry run again.`);
        const fileName = `${REV_NOTE} – from Rev 2 ${String(p.upload.file_name ?? '')}`.slice(0, 255);
        const over: Record<string, string> = {
          file_name: '$2::text', row_count: '$3::int', status: `'DRAFT'`, uploaded_by_id: '$4::int', uploaded_by_name: '$5::text',
          confirmed_by_id: 'NULL', confirmed_by_name: 'NULL', confirmed_at: 'NULL', override_note: 'NULL', created_at: 'now()',
        };
        const [nu] = await tx.$queryRawUnsafe<{ id: number }[]>(
          `INSERT INTO bom_uploads (${upCols.map(qi).join(', ')}) SELECT ${upCols.map((c) => over[c] ?? qi(c)).join(', ')} FROM bom_uploads WHERE id = $1 RETURNING id`,
          p.upload.id, fileName, p.pieces.length + HINGE_PARTS.length, user.id, by,
        );
        const newId = Number(nu.id);
        // Rev 2 lines copied as they are (every column), old -> new id kept for the line validations.
        const idMap = new Map<number, number>();
        for (const x of p.pieces) {
          const [np] = await tx.$queryRawUnsafe<{ id: number }[]>(
            `INSERT INTO bom_pieces (upload_id, ${pcCols.map(qi).join(', ')}) SELECT $2::int, ${pcCols.map(qi).join(', ')} FROM bom_pieces WHERE id = $1 RETURNING id`,
            x.id, newId,
          );
          idMap.set(Number(x.id), Number(np.id));
        }
        // The 3 hinge parts.
        const added: { mark: string; id: number; totalQty: number; totalWtKg: number | null }[] = [];
        for (const [i, x] of parts.entries()) {
          const v = addedPieceValues(x.h, p.sets, x.std.kgPerM);
          const desc = describe(x.h, p.short);
          const raw = {
            ...hint,
            Mark: x.h.mark, Description: desc, Section: x.h.section, Length: x.h.lengthMm, 'Qty/Set': x.h.qtyPerSet,
            Remarks: x.h.remark ?? null, 'Typed kg/pc (not used)': x.h.typedKgPerPc ?? null, 'Standard kg/pc': v.unitWtKg, 'kg basis': x.std.source,
            toConfirm: x.h.toConfirm ?? [], weightFlag: x.typedFlag, source: `${REV_NOTE} – maintenance HINGE_PARTS_OZ26826`,
          };
          const row = await tx.bomPiece.create({
            data: {
              uploadId: newId, orderId: p.orderId, rowNo: maxRow + i + 1, markNo: x.h.mark, description: desc, section: x.h.section, sectionKey: x.key,
              lengthMm: x.h.lengthMm, qtyPerSet: v.qtyPerSet, sets: v.sets, totalQty: v.totalQty, kgPerM: v.kgPerM, unitWtKg: v.unitWtKg, totalWtKg: v.totalWtKg,
              raw: JSON.parse(JSON.stringify(raw)), assemblyPrefix: (p.template?.assembly_prefix as string | null) ?? null,
            },
            select: { id: true },
          });
          added.push({ mark: x.h.mark, id: row.id, totalQty: v.totalQty, totalWtKg: v.totalWtKg });
          await tx.editLog.create({ data: { tableName: 'bom_pieces', recordId: row.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ po: p.po, upload: newId, ...raw, totalQty: v.totalQty, totalWtKg: v.totalWtKg }).slice(0, 5000), userId: user.id, userName: by } });
        }
        await recheckUpload(tx, newId);
        // Line validations (indent approval) of the unchanged Rev 2 lines follow their copies; new lines stay pending.
        let carried = 0;
        const hasPv = (await tx.$queryRawUnsafe<{ t: string | null }[]>(`SELECT to_regclass('part_validations')::text AS t`))[0]?.t;
        if (hasPv && pvCols.length) {
          for (const [oldId, nid] of idMap) {
            const n = await tx.$executeRawUnsafe(
              `INSERT INTO part_validations (bom_upload_id, bom_piece_id, remark, ${pvCols.map(qi).join(', ')})
               SELECT $2::int, $3::int, concat_ws(' | ', nullif(remark, ''), $4::text), ${pvCols.map(qi).join(', ')} FROM part_validations WHERE bom_piece_id = $1
               AND NOT EXISTS (SELECT 1 FROM part_validations x WHERE x.bom_piece_id = $3)`,
              oldId, newId, nid, `Carried from Rev 2 line #${oldId} (unchanged) – ${REV_NOTE}`,
            );
            carried += n;
          }
        }
        await tx.editLog.create({
          data: {
            tableName: 'bom_uploads', recordId: newId, fieldName: 'ALL_FIELDS', oldValue: `Rev 2 = upload #${p.upload.id} (kept as history)`,
            newValue: JSON.stringify({ po: p.po, note: REV_NOTE, status: 'DRAFT', copied: idMap.size, added: added.map((a) => a.mark), sets: p.sets, validationsCarried: carried, idMap: Object.fromEntries(idMap) }).slice(0, 5000),
            userId: user.id, userName: by,
          },
        });
        return { newId, added, carried, copied: idMap.size };
      },
      { timeout: 120_000, maxWait: 15_000 },
    );
    applied.push({ order: p.po, step: 'BOM Rev 3', result: `upload #${res.newId} (DRAFT): ${res.copied} Rev 2 lines copied, ${res.added.length} added (${res.added.map((a) => `${a.mark} #${a.id} ${a.totalQty} pcs ${a.totalWtKg} kg`).join('; ')}), ${res.carried} line validation(s) carried; Rev 2 #${p.upload.id} kept` });

    // Part drawings for the 3 marks: generated, stored, linked – unvalidated (Satya's validation queue).
    try {
      const { generateMissingPartDrawings } = await import('@/modules/drawingmap/server/autoDrawings');
      const { norm } = await import('@/lib/drawingmap/mapping');
      const au = { id: user.id, name: by, role: 'Admin' } as unknown as Parameters<typeof generateMissingPartDrawings>[1];
      const toConfirm = Object.fromEntries(HINGE_PARTS.map((h) => [h.mark, h.toConfirm ?? []]));
      const g = await generateMissingPartDrawings(p.orderId, au, { marks: MARKS, toConfirm });
      applied.push({ order: p.po, step: 'Part drawings', result: g.note, file_id: g.fileId ?? '–' });
      if (g.fileId) {
        const [f] = await q(`SELECT drawing_no, sheet, meta FROM drawing_files WHERE id = $1`, g.fileId);
        const pageMarks = ((f?.meta as { pageMarks?: string[] } | null)?.pageMarks ?? []) as string[];
        for (const m of MARKS) {
          const page = pageMarks.findIndex((x) => norm(x) === norm(m)) + 1;
          applied.push({ order: p.po, step: `Part drawing ${m}`, result: page ? `${f?.drawing_no} sheet ${f?.sheet} page ${page} – not validated (Satya's queue)` : 'no page for this mark – see the note above', file_id: g.fileId, link: page ? `/api/drawings/open?id=${g.fileId}&page=${page}` : '–' });
        }
      }
    } catch (e) {
      applied.push({ order: p.po, step: 'Part drawings', result: `NOT generated: ${(e as Error).message} – use "Generate missing production drawings" on the order` });
    }
  }
  return { ...report, Applied: applied };
}
