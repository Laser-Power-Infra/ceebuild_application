// ASSAM_DRG_1412 (Puja 14-12-2026): BOM and production (part) drawings of the Assam DTR fencing orders exactly as per
// the client approved drawing RDSS/ASSAM/22 Rev 00 (APDCL letter APDCL/CGM(PP&D)/RDSS/GTP/LASER/64 dt 10-08-2023).
// Orders: WO-29 (docket CEE-000542, PO OZ26D08-001 / "PO AWAITED – ADV-33SETS", 33 sets) and WO-9 (docket CEE-000538,
// PO OZ26826-003, 100 sets) – found on the server by docket / PO, the ids are only checked.
//  1. Posts A1 / A2 / A3: hole / feature schedule = ONE Ø18 earthing hole on leg A at 1140 from end A (540 embedded +
//     FGL+600), gauge 40; fish-tail at end A (150 slit along the root, each leg cold-bent 15° outward – detail as drawing
//     symbol, size Ceebuild standard); belting welds: bottom flat seated on the coping top (890 from end A), top flat
//     flush with the post top (2340). Every hole found now (drawing features, current part drawings) is listed and the
//     hole / fish-tail / weld rows of the posts replaced (order rows + the RDSS/ASSAM/22 library row when there is one).
//     No M1 / M2 holes in the posts (mesh strips are welded). Weld check sheet: approved values vs the stored data.
//  2. A3 description "intermediate / corner" -> "corner".
//  3. M1 / M2: Flat 75x6 × 1450, 5 / 2 per set exactly as BOM CPL0000108 Rev 3, no holes; "low-confidence – confirm"
//     replaced by the basis note "Not on approved drg – as BOM CPL0000108 Rev 3 (PO)".
//  4. K1, A1-KIT, A1-KIT2: BOM Rev 3 values kept, same basis note; production drawings made (WO-29 had none).
//  5. Bought-out KABJA (hinge 1x4 inch) kept out of the BOM; its open purchase lines on WO-29 cancelled (purchase line
//     state CANCELLED with the reason – never deleted); everything found is listed (WO-9: listed only).
//  6. BOM Rev 5 (next number) per order = a new DRAFT upload (revision path of HINGE_PARTS_OZ26826), never validated;
//     production drawings CB/<docket>/PD/P-<mark> next revision (expected Rev 3) for A1, A2, A3, M1, M2, K1, A1-KIT,
//     A1-KIT2 – DRAFT, Validated blank; their older single-mark sheets / generated drawings superseded.
//  7. WO-9: drawing / BOM records only – no production, dispatch, stock or indent change; its open items are listed.
//  Dry run = the planned changes report (+ the sheets as PDFs in the run's files for review). Every change in edit_logs
//  with the reason; Undo = the run's BOM uploads, sheets and feature rows go, the rest back from the run's copy.
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import type { PartDrawingModel, PartHole } from '@/lib/fabdrawing/partAssembly';
import type { SheetExtras } from '@/lib/fabdrawing/fencingSheets';
import type { PartFeature } from '@/lib/drawingmap/partLayout';
import {
  APDCL_LETTER,
  ASSAM_DRG,
  ASSAM_DRG_REV,
  BASIS_NOTE,
  KIT_MARKS,
  POST_MARKS,
  REASON,
  REV_NOTE,
  SHEET_MARKS,
  STRIP_MARKS,
  STRIP_SPEC,
  a3Description,
  bomRevNo,
  isKabja,
  mk,
  nextRev,
  postFeatureRows,
  postSchedule,
  scheduleText,
  scrubLowConfidence,
  weldCheck,
} from '@/lib/orders/assamDrg';

export const ASSAM_DRG_JOB = 'ASSAM_DRG_1412';
export const ASSAM_DRG_LABEL =
  'Assam DTR fencing as per the client approved drawing RDSS/ASSAM/22 Rev 00 (APDCL letter …/LASER/64 dt 10-08-2023; Puja 14-12-2026) – WO-29 (CEE-000542, 33 sets) and WO-9 (CEE-000538, 100 sets): posts A1 / A2 / A3 one Ø18 earthing hole at 1140 from end A (gauge 40, leg A) + fish-tail end A + belting welds at 890 / 2340, old holes removed; A3 = corner post; M1 / M2 Flat 75x6 × 1450 (5 / 2 per set) no holes, K1 / A1-KIT / A1-KIT2 as BOM CPL0000108 Rev 3 with the basis note; KABJA hinge kept out of the BOM and its open WO-29 purchase lines cancelled; BOM Rev 5 (DRAFT) + production drawings Rev 3 (DRAFT, not validated) for A1, A2, A3, M1, M2, K1, A1-KIT, A1-KIT2 on both orders. WO-9: drawing / BOM records only. Dry run = planned changes (before -> after). Undo restores all.';

const JOB = ASSAM_DRG_JOB;
const DRG_KEY = 'RDSSASSAM22';
const COMPANY = 'Ceebuild Company Pvt. Ltd.';
const FINISH = 'Hot dip galvanised – IS 2629 / IS 4759';
const EXPECT_BOM_REV = 5;
const EXPECT_SHEET_REV = 3;
const EXPECT_KABJA_NOS = 66;
/** WO-9 short supply expected by Puja (reported, never changed). */
const WO9_EXPECT_OPEN: Record<string, number> = { M1: 500, M2: 200, 'A1-KIT2': 200, 'A1-KIT': 200, K1: 200 };
/** dtrFencing DTR_DEFAULT_RULES.postBottomClearMm (template rule behind BOM CPL0000108). */
const POST_BOTTOM_CLEAR_MM = 60;
const ASSEMBLY_GUIDE: Record<string, number> = { A1: 1, 'A1-KIT2': 1, 'A1-KIT': 1, A2: 2, A3: 4, K1: 3, M1: 5, M2: 5 };

type Row = Record<string, unknown>;
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const r3 = (v: number) => Math.round(v * 1000 + 1e-7) / 1000;
const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
const key = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const kind = (m: string) => ((POST_MARKS as readonly string[]).includes(m) ? 'POST' : (STRIP_MARKS as readonly string[]).includes(m) ? 'STRIP' : (KIT_MARKS as readonly string[]).includes(m) ? 'KIT' : 'OTHER');
const SHEET_SET = new Set<string>(SHEET_MARKS.map(mk));

interface OrderRow {
  id: number;
  po_number: string;
  docket_no: string | null;
  client: string | null;
  state: string | null;
  project: string | null;
  end_client: string | null;
  scheme: string | null;
  po_date: Date | null;
}
interface PieceChange {
  oldId: number | null;
  /** Copy of a Rev 3 line (mark missing on the latest BOM). */
  fromRev3Id: number | null;
  mark: string;
  set: Record<string, unknown>;
  before: Row;
  after: Row;
}
interface SheetPlan {
  orderId: number;
  po: string;
  mark: string;
  drawingNo: string;
  revision: number;
  model: PartDrawingModel;
  extras: SheetExtras;
  supersedeFiles: { id: number; label: string }[];
  supersedeGens: { id: number; label: string }[];
}

export async function runAssamDrg1412(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const q = <T = Row>(sql: string, ...a: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...a);
  const { clientLabel, projectRef } = await import('@/lib/orders/clientRef');
  const { standardHoles } = await import('@/lib/fabdrawing/featureBasis');
  const { weldOf } = await import('./jobFencingPd');
  const { HINGE_PARTS } = await import('./jobHingeParts');

  const summary: Row[] = [];
  const bomSheet: Row[] = [];
  const holeSheet: Row[] = [];
  const featureRowsSheet: Row[] = [];
  const revSheet: Row[] = [];
  const weldSheet: Row[] = [];
  const kabjaSheet: Row[] = [];
  const wo9Sheet: Row[] = [];
  const confirm: Row[] = [];
  const applied: Row[] = [];
  const tbc = (order: string, what: string, why: string) => confirm.push({ order, item: what, to_confirm: why });

  // ---------------------------------------------------------------- the two orders (found, ids checked)
  const cands = await q<OrderRow>(
    `SELECT id, po_number, docket_no, client, state, project, end_client, scheme, po_date FROM orders
     WHERE upper(btrim(coalesce(docket_no, ''))) IN ('CEE-000542', 'CEE-000538')
        OR regexp_replace(upper(po_number), '[^A-Z0-9]', '', 'g') IN ('OZ26D08001', 'OZ26826003')
        OR (upper(po_number) LIKE 'PO AWAITED%' AND upper(po_number) LIKE '%ADV-33SETS%')
     ORDER BY id`,
  );
  const pk = (o: OrderRow) => key(o.po_number);
  const wo29 = cands.find((o) => o.id === 29 && (String(o.docket_no ?? '').toUpperCase() === 'CEE-000542' || pk(o) === 'OZ26D08001' || /ADV33SETS/.test(pk(o)))) ?? cands.find((o) => String(o.docket_no ?? '').toUpperCase() === 'CEE-000542') ?? cands.find((o) => pk(o) === 'OZ26D08001' || /ADV33SETS/.test(pk(o)));
  const wo9 = cands.find((o) => o.id === 9 && pk(o) === 'OZ26826003') ?? cands.find((o) => pk(o) === 'OZ26826003');
  if (!wo29) throw new Error('WO-29 (docket CEE-000542 / PO OZ26D08-001) not found.');
  if (!wo9) throw new Error('WO-9 (docket CEE-000538 / PO OZ26826-003) not found.');
  for (const [o, want, label] of [[wo29, 29, 'WO-29'], [wo9, 9, 'WO-9']] as [OrderRow, number, string][]) {
    summary.push({ item: `${label} found`, value: `order id ${o.id} · docket ${o.docket_no ?? '–'} · PO ${o.po_number}${o.id !== want ? ` – NOT id ${want} as briefed (found by docket / PO; used)` : ''}` });
    if (o.id !== want) tbc(label, 'Order id', `found id ${o.id}, briefed ${want} – check the order`);
  }
  const orders = [
    { o: wo29, label: 'WO-29', supplied: false },
    { o: wo9, label: 'WO-9', supplied: true },
  ];
  const orderIds = orders.map((x) => x.o.id);
  const nameOf = (id: number) => orders.find((x) => x.o.id === id)?.label ?? `#${id}`;

  // Approved Drawing Library row(s) of RDSS/ASSAM/22 (features may sit there, shared by both orders).
  const libIds = (await q<{ id: number }>(`SELECT id FROM approved_drawings WHERE regexp_replace(upper(drawing_no), '[^A-Z0-9]', '', 'g') = $1 ORDER BY id`, DRG_KEY).catch(() => [])).map((r) => Number(r.id));
  const hasOrderCol = Number((await q<{ n: number }>(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'drawing_features' AND column_name = 'order_id'`))[0]?.n ?? 0) > 0;
  const sm = await q<{ section_key: string; kg_per_m: unknown }>(`SELECT section_key, kg_per_m FROM section_master`).catch(() => []);
  const smKg = new Map(sm.map((s) => [String(s.section_key).toUpperCase(), num(s.kg_per_m)]));

  // ---------------------------------------------------------------- per order: BOM Rev 5 plan
  type BomPlan = { orderId: number; label: string; latest: Row; pieces: Row[]; curRev: number | null; newRev: number; changes: PieceChange[]; dropIds: number[]; sets: number; rev3: Row | null; newPieces: Row[] };
  const bomPlans: BomPlan[] = [];
  for (const { o, label } of orders) {
    const uploads = await q(`SELECT id, file_name, status, created_at FROM bom_uploads WHERE order_id = $1 ORDER BY id`, o.id);
    if (!uploads.length) throw new Error(`${label} has no BOM.`);
    const latest = uploads[uploads.length - 1];
    const pieces = await q(`SELECT * FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`, latest.id);
    const revs = uploads.map((u) => bomRevNo(String(u.file_name ?? ''))).filter((n): n is number => n !== null);
    const curRev = bomRevNo(String(latest.file_name ?? '')) ?? (revs.length ? Math.max(...revs) : null);
    const newRev = revs.length ? Math.max(...revs) + 1 : uploads.length;
    const rev3 = [...uploads].reverse().find((u) => bomRevNo(String(u.file_name ?? '')) === 3) ?? null;
    const rev3Pieces = rev3 ? await q(`SELECT * FROM bom_pieces WHERE upload_id = $1 ORDER BY row_no, id`, rev3.id) : [];
    const sets = num(pieces.find((p) => num(p.sets))?.sets) ?? 0;
    const changes: PieceChange[] = [];
    const dropIds: number[] = [];
    if (newRev !== EXPECT_BOM_REV) tbc(label, 'BOM revision', `latest BOM is "${latest.file_name}" (Rev ${curRev ?? '?'}) – the new revision is Rev ${newRev}, not Rev ${EXPECT_BOM_REV} as briefed`);
    if (!rev3) tbc(label, 'BOM CPL0000108 Rev 3', 'no BOM upload named "Rev 3" on the order – K1 / A1-KIT / A1-KIT2 kept as on the latest BOM; M1 / M2 from the brief');
    const view = (p: Row) => ({ mark: p.mark_no, description: p.description, section: p.section, length_mm: num(p.length_mm), qty_per_set: num(p.qty_per_set), total_qty: num(p.total_qty), kg_per_m: num(p.kg_per_m), total_wt_kg: num(p.total_wt_kg), basis: (p.raw as Row | null)?.basis ?? '–', flags: [...(((p.raw as Row | null)?.flags as string[] | undefined) ?? []), p.issues].filter(Boolean).join(' | ') || '–' });
    const weigh = (set: Record<string, unknown>, p: Row) => {
      const L = num(set.length_mm ?? p.length_mm);
      const qps = num(set.qty_per_set ?? p.qty_per_set);
      const kgm = num(set.kg_per_m ?? p.kg_per_m);
      const s = num(p.sets) ?? sets;
      const unit = kgm != null && L != null ? r3((kgm * L) / 1000) : num(p.unit_wt_kg);
      const tq = qps != null && s ? r3(qps * s) : num(p.total_qty);
      return { unit_wt_kg: unit, total_qty: tq, total_wt_kg: unit != null && tq != null ? r3(unit * tq) : num(p.total_wt_kg) };
    };
    const seen = new Set<string>();
    for (const p of pieces) {
      const m = mk(p.mark_no);
      seen.add(m);
      const desc = String(p.description ?? '');
      if (isKabja(String(p.mark_no ?? ''), desc, String(p.section ?? ''))) {
        dropIds.push(Number(p.id));
        bomSheet.push({ order: label, change: 'NOT COPIED to the new revision', ...view(p), after: 'bought-out KABJA kept OUT of the BOM (Puja 14-12-2026)' });
        continue;
      }
      const set: Record<string, unknown> = {};
      const raw = (p.raw ?? {}) as Record<string, unknown>;
      let newRaw: Record<string, unknown> | null = null;
      let newIssues: string | null | undefined;
      const k = kind(m);
      if (m === 'A3') {
        const d = a3Description(desc);
        if (d !== desc) set.description = d;
        for (const rk of ['Description', 'description', 'item', 'Item']) if (typeof raw[rk] === 'string' && /intermediate\s*\/\s*corner/i.test(String(raw[rk]))) newRaw = { ...(newRaw ?? raw), [rk]: a3Description(String(raw[rk])) };
      }
      if (k === 'STRIP' || k === 'KIT') {
        const want = k === 'STRIP' ? { ...STRIP_SPEC[m as keyof typeof STRIP_SPEC], kg: null as number | null, key: null as string | null } : (() => {
          const r = rev3Pieces.find((x) => mk(x.mark_no) === m);
          return r ? { section: String(r.section ?? ''), lengthMm: num(r.length_mm), qtyPerSet: num(r.qty_per_set), kg: num(r.kg_per_m), key: (r.section_key as string | null) ?? null } : null;
        })();
        if (want) {
          if (want.section && String(p.section ?? '') !== want.section) set.section = want.section;
          if (want.key && String(p.section_key ?? '') !== want.key) set.section_key = want.key;
          if (want.lengthMm != null && num(p.length_mm) !== want.lengthMm) set.length_mm = want.lengthMm;
          if (want.qtyPerSet != null && num(p.qty_per_set) !== want.qtyPerSet) set.qty_per_set = want.qtyPerSet;
          if (want.kg != null && num(p.kg_per_m) !== want.kg) set.kg_per_m = want.kg;
          if (k === 'STRIP' && (set.section || set.length_mm) && num(p.kg_per_m) == null) set.kg_per_m = smKg.get('FLAT75X6') ?? null;
        }
        const s = scrubLowConfidence(newRaw ?? raw, p.issues as string | null);
        newRaw = { ...s.raw, basisBy: `${JOB} – ${REASON}` };
        newIssues = s.issues;
        if (s.removed.length) bomSheet.push({ order: label, change: 'flag removed', mark: p.mark_no, flags: s.removed.join(' | '), after: `basis: ${BASIS_NOTE}` });
      }
      if (set.length_mm !== undefined || set.qty_per_set !== undefined || set.kg_per_m !== undefined) Object.assign(set, weigh(set, p));
      if (newRaw) set.raw = newRaw;
      if (newIssues !== undefined && newIssues !== (p.issues ?? null)) set.issues = newIssues;
      if (!Object.keys(set).length) continue;
      const after = { ...view({ ...p, ...set }) };
      changes.push({ oldId: Number(p.id), fromRev3Id: null, mark: String(p.mark_no), set, before: view(p), after });
      bomSheet.push({ order: label, change: 'CHANGED', ...Object.fromEntries(Object.entries(view(p)).map(([a, b]) => [`${a}_before`, b])), ...Object.fromEntries(Object.entries(after).map(([a, b]) => [`${a}_after`, b])) });
    }
    // Marks of Rev 3 the latest BOM lost (M1 / M2 / K1 / A1-KIT / A1-KIT2): copied from Rev 3.
    for (const m of [...STRIP_MARKS, ...KIT_MARKS]) {
      if (seen.has(mk(m))) continue;
      const r = rev3Pieces.find((x) => mk(x.mark_no) === mk(m));
      if (!r) {
        tbc(label, `Mark ${m}`, 'not on the latest BOM and not on BOM Rev 3 – not added (never invented)');
        continue;
      }
      const s = scrubLowConfidence(r.raw as Row | null, r.issues as string | null);
      const set = { raw: { ...s.raw, basisBy: `${JOB} – ${REASON}`, copiedFromRev3: Number(r.id) }, issues: s.issues };
      changes.push({ oldId: null, fromRev3Id: Number(r.id), mark: m, set, before: { mark: m, note: 'not on the latest BOM' }, after: view({ ...r, ...set }) });
      bomSheet.push({ order: label, change: 'ADDED from BOM Rev 3', ...view({ ...r, ...set }) });
    }
    const changedIds = new Set(changes.map((c) => c.oldId));
    const unchanged = pieces.filter((p) => !changedIds.has(Number(p.id)) && !dropIds.includes(Number(p.id))).length;
    bomSheet.push({ order: label, change: 'UNCHANGED', mark: `${unchanged} line(s) copied as they are`, description: `from upload #${latest.id} "${latest.file_name}" (${latest.status}) – kept as history` });
    const newPieces = [
      ...pieces.filter((p) => !dropIds.includes(Number(p.id))).map((p) => ({ ...p, ...(changes.find((c) => c.oldId === Number(p.id))?.set ?? {}) })),
      ...changes.filter((c) => c.fromRev3Id).map((c) => ({ ...rev3Pieces.find((r) => Number(r.id) === c.fromRev3Id)!, ...c.set })),
    ];
    bomPlans.push({ orderId: o.id, label, latest, pieces, curRev, newRev, changes, dropIds, sets, rev3, newPieces });
  }

  // ---------------------------------------------------------------- hole / feature schedule: what is there now
  const marksIn = [...SHEET_SET];
  const featScope = `(${hasOrderCol ? 'order_id = ANY($1::int[])' : 'cardinality($1::int[]) < 0'} OR drawing_id = ANY($2::int[]))`;
  const feats = await q(`SELECT * FROM drawing_features WHERE ${featScope} AND regexp_replace(upper(mark_no), '\\s+', '', 'g') = ANY($3::text[]) ORDER BY id`, orderIds, libIds, [...marksIn, 'B1', 'B2', 'B3']).catch(() => [] as Row[]);
  const files = await q(`SELECT id, order_id, drawing_no, revision, marks, meta, source, status, created_at FROM drawing_files WHERE order_id = ANY($1::int[]) AND kind = 'PRODUCTION' ORDER BY id`, orderIds);
  const gens = await q(`SELECT id, order_id, mark_no, drawing_no, rev, status, data FROM generated_drawings WHERE order_id = ANY($1::int[]) AND kind = 'PART' ORDER BY id`, orderIds).catch(() => [] as Row[]);
  const marksOf = (f: Row) => [...new Set(String(f.marks ?? '').split(',').map(mk).filter(Boolean))];
  const modelOf = (f: Row, m: string): PartDrawingModel | null => {
    const meta = (f.meta ?? null) as { partModel?: PartDrawingModel; pageModels?: PartDrawingModel[]; pageMarks?: string[] } | null;
    const pi = (meta?.pageMarks ?? []).map(mk).indexOf(m);
    const x = (pi >= 0 ? meta?.pageModels?.[pi] : undefined) ?? meta?.partModel ?? null;
    return x && (x as { kind?: string }).kind === 'PART' ? x : null;
  };
  const holesShown = (p: PartDrawingModel | null): string => {
    if (!p) return 'no stored model (holes as printed on the file)';
    if (p.holes == null && !p.holesNeverAssumed) {
      const std = standardHoles(p as never);
      return std ? `${scheduleText(std as PartHole[], p.features ?? [], p.bends ?? [])} ('IS / drawing standard' – printed, not stored)` : scheduleText(null, p.features ?? [], p.bends ?? []);
    }
    return scheduleText(p.holes ?? null, p.features ?? [], p.bends ?? []);
  };
  const featText = (rows: Row[]) =>
    rows.map((f) => `${f.kind}${num(f.dia_mm) ? ` Ø${num(f.dia_mm)}` : ''}${f.positions ? ` @ ${f.positions}` : ''}${num(f.offset_mm) != null ? ` g ${num(f.offset_mm)}` : ''}${f.face ? ` ${f.face}` : ''}${num(f.bend_angle) != null ? ` ${num(f.bend_angle)}°` : ''} (${f.source}${f.drawing_id ? `, library #${f.drawing_id}` : f.order_id ? `, ${nameOf(Number(f.order_id))}` : ''}, row #${f.id})`).join('; ') || 'none';

  // Rows to delete (posts: hole / fish-tail / weld / "none"; strips: hole / slot) and rows to add.
  const delRows: Row[] = [];
  const addRows: { orderId: number | null; drawingId: number | null; mark: string; spec: ReturnType<typeof postFeatureRows>[number] }[] = [];
  const postLen = (orderId: number, m: string) => num(bomPlans.find((b) => b.orderId === orderId)?.newPieces.find((p) => mk(p.mark_no) === m)?.length_mm);
  for (const m of marksIn) {
    const k = kind(m);
    const mine = feats.filter((f) => mk(f.mark_no) === m);
    const del = mine.filter((f) => (k === 'POST' ? ['HOLE', 'FISHTAIL', 'WELD', 'NONE'] : k === 'STRIP' ? ['HOLE', 'SLOT'] : []).includes(String(f.kind).toUpperCase()));
    for (const f of del) if (!delRows.some((x) => x.id === f.id)) delRows.push(f);
  }
  for (const { o } of orders) {
    for (const m of POST_MARKS) {
      if (!hasOrderCol || !bomPlans.find((b) => b.orderId === o.id)?.newPieces.some((p) => mk(p.mark_no) === m)) continue;
      for (const spec of postFeatureRows(postLen(o.id, m))) addRows.push({ orderId: o.id, drawingId: null, mark: m, spec });
    }
    for (const m of STRIP_MARKS) {
      const left = feats.filter((f) => mk(f.mark_no) === m && !delRows.some((d) => d.id === f.id) && (Number(f.order_id) === o.id || libIds.includes(Number(f.drawing_id))));
      if (!left.length && hasOrderCol) addRows.push({ orderId: o.id, drawingId: null, mark: m, spec: { kind: 'NONE', positions: null, diaMm: null, offsetMm: null, face: null, count: null, bendAngle: null, weldType: null, weldLength: null, source: 'DRAWING', toConfirm: false, note: `No holes – mesh strip welded (${BASIS_NOTE}) – ${REASON}` } });
    }
  }
  // Library row of RDSS/ASSAM/22: the posts' rows there too (it is read before the order rows), once.
  const lib = libIds[libIds.length - 1] ?? null;
  if (lib) for (const m of POST_MARKS) for (const spec of postFeatureRows(postLen(wo29.id, m) ?? postLen(wo9.id, m))) addRows.push({ orderId: null, drawingId: lib, mark: m, spec });
  if (!libIds.length) summary.push({ item: 'Approved Drawing Library', value: `${ASSAM_DRG} has no library row – features kept on the orders (drawing_features.order_id)` });
  if (!hasOrderCol && !lib) tbc('both', 'Drawing features', 'drawing_features.order_id missing and no library row – the hole / feature rows cannot be stored (sheets still carry them)');
  for (const f of delRows) featureRowsSheet.push({ action: apply ? 'deleted' : 'to delete', scope: f.drawing_id ? `library #${f.drawing_id} (both orders)` : nameOf(Number(f.order_id)), mark: f.mark_no, row: featText([f]) });
  for (const a of addRows) featureRowsSheet.push({ action: apply ? 'added' : 'to add', scope: a.drawingId ? `library #${a.drawingId} (both orders)` : nameOf(Number(a.orderId)), mark: a.mark, row: `${a.spec.kind}${a.spec.diaMm ? ` Ø${a.spec.diaMm}` : ''}${a.spec.positions ? ` @ ${a.spec.positions}` : ''}${a.spec.offsetMm != null ? ` g ${a.spec.offsetMm}` : ''}${a.spec.bendAngle != null ? ` ${a.spec.bendAngle}°` : ''}${a.spec.weldLength != null ? ` slit ${a.spec.weldLength}` : ''} · ${a.spec.source} · ${a.spec.note}` });

  // ---------------------------------------------------------------- production drawings (sheets) plan
  const sheets: SheetPlan[] = [];
  const date = ist(new Date());
  const hingeTbc = new Map(HINGE_PARTS.map((h) => [mk(h.mark), h.toConfirm ?? []]));
  for (const { o, label } of orders) {
    const bp = bomPlans.find((b) => b.orderId === o.id)!;
    const docket = o.docket_no ?? `ORD-${o.id}`;
    const ref = { client: o.client, state: o.state, project: o.project, endClient: o.end_client, scheme: o.scheme, poDate: o.po_date };
    const dctx: PartDrawingModel['ctx'] = {
      company: COMPANY,
      poNumber: o.po_number,
      client: clientLabel(ref as never) || o.client,
      projectRef: projectRef(ref as never),
      state: o.state ?? null,
      parent: { drawingNo: ASSAM_DRG, revision: ASSAM_DRG_REV, approvalRef: APDCL_LETTER, available: true, sheet: true },
      finish: FINISH,
      date,
      preparedBy: user?.name ?? 'dry run',
    };
    for (const m of SHEET_MARKS) {
      const p = bp.newPieces.find((x) => mk(x.mark_no) === mk(m));
      const k = kind(mk(m));
      const before = [
        ...files.filter((f) => Number(f.order_id) === o.id && f.status === 'CURRENT' && marksOf(f).includes(mk(m))).map((f) => `${f.drawing_no} Rev ${f.revision} (file #${f.id}${marksOf(f).length > 1 ? `, combined ${marksOf(f).length} marks – reference, kept` : ''}): ${holesShown(modelOf(f, mk(m)))}`),
        ...gens.filter((g) => Number(g.order_id) === o.id && g.status !== 'SUPERSEDED' && mk(g.mark_no) === mk(m)).map((g) => `${g.drawing_no} Rev ${g.rev} (generated #${g.id}, ${g.status}): ${holesShown(g.data as PartDrawingModel)}`),
      ];
      const featBefore = featText(feats.filter((f) => mk(f.mark_no) === mk(m) && (Number(f.order_id) === o.id || libIds.includes(Number(f.drawing_id)))));
      if (!p) {
        holeSheet.push({ order: label, mark: m, drawing_features_before: featBefore, part_drawings_before: before.join(' || ') || 'none', after: 'MARK NOT ON THE BOM – no sheet' });
        tbc(label, `Mark ${m}`, 'not on the new BOM – no production drawing made');
        continue;
      }
      const L = num(p.length_mm);
      let holes: PartHole[] | null;
      let features: PartFeature[] = [];
      const toConfirm: string[] = [];
      const open: string[] = [];
      if (k === 'POST') {
        const s = postSchedule(L);
        holes = s.holes;
        features = s.features;
        toConfirm.push(...s.toConfirm, 'Weld size / WPS of the belting welds – not on the approved drawing');
        for (const t of s.toConfirm) tbc(label, `${m} length`, t);
      } else if (k === 'STRIP') {
        holes = [];
        toConfirm.push('Welding of the mesh strip (size / pitch) – not on the approved drawing');
      } else {
        const own = feats.filter((f) => mk(f.mark_no) === mk(m) && String(f.kind).toUpperCase() === 'HOLE' && (Number(f.order_id) === o.id || libIds.includes(Number(f.drawing_id))));
        holes = own.length ? own.flatMap((f) => String(f.positions ?? '').split(',').map((x) => Number(x.trim())).filter((x) => Number.isFinite(x)).map((pos) => ({ diaMm: num(f.dia_mm) ?? 0, positionMm: pos, gaugeMm: num(f.offset_mm), face: 0, source: String(f.source), note: (f.note as string | null) ?? null }))) : null;
        if (!own.length) for (const t of hingeTbc.get(mk(m)) ?? []) {
          toConfirm.push(t);
          tbc(label, m, t);
        }
      }
      const fileRevs = files.filter((f) => key(f.drawing_no) === key(`CB/${docket}/PD/P-${mk(m)}`)).map((f) => String(f.revision));
      const drawingNo = `CB/${docket}/PD/P-${mk(m)}`;
      const revision = nextRev(fileRevs);
      if (revision !== EXPECT_SHEET_REV) tbc(label, `${drawingNo}`, `next revision is Rev ${revision} (existing: ${fileRevs.join(', ') || 'none'}), not Rev ${EXPECT_SHEET_REV} as briefed – Rev ${revision} used`);
      const qps = num(p.qty_per_set) ?? 0;
      const sets = num(p.sets) ?? bp.sets;
      const kgm = num(p.kg_per_m);
      const model: PartDrawingModel = {
        kind: 'PART',
        ref: { drawingNo, rev: `R${revision}`, status: 'DRAFT' },
        ctx: dctx,
        mark: String(p.mark_no).trim(),
        member: String(p.description ?? p.mark_no).split(' – ').slice(0, 2).join(' – ').slice(0, 80),
        item: 'DTR fencing (Assam RDSS)',
        section: String(p.section ?? ''),
        lengthMm: L,
        qtyPerSet: qps,
        sets,
        totalQty: num(p.total_qty) ?? Math.round(qps * sets),
        unitWtKg: kgm != null && L ? r3((kgm * L) / 1000) : num(p.unit_wt_kg),
        operations: [],
        basis: k === 'POST' ? `${ASSAM_DRG} Rev ${ASSAM_DRG_REV} (${APDCL_LETTER}); BOM Rev ${bp.newRev}` : `${BASIS_NOTE}; BOM Rev ${bp.newRev}`,
        toConfirm,
        assemblyDrawingNo: `CB/${docket}/AG-${ASSEMBLY_GUIDE[mk(m)] ?? '–'}`,
        holes,
        bends: [],
        features,
        holesNeverAssumed: true,
        bom: { section: (p.section as string | null) ?? null, lengthMm: L },
      };
      const extras: SheetExtras = {
        finish: 'GALV',
        finishText: FINISH,
        kgPerM: kgm,
        lengthTol: null,
        weld: weldOf('ASSAM', mk(m)),
        bomLine: `BOM Rev ${bp.newRev} – ${p.mark_no} ${p.section ?? ''} × ${L ?? '?'} mm`,
        approvedRef: `${ASSAM_DRG} Rev ${ASSAM_DRG_REV} – ${APDCL_LETTER}`,
        stamp: null,
        statusText: `Rev R${revision} – DRAFT – not validated (Validated: blank)`,
        openPoints: open,
      };
      const supersedeFiles = files.filter((f) => Number(f.order_id) === o.id && f.status === 'CURRENT' && marksOf(f).length === 1 && marksOf(f)[0] === mk(m)).map((f) => ({ id: Number(f.id), label: `${f.drawing_no} Rev ${f.revision}` }));
      const supersedeGens = gens.filter((g) => Number(g.order_id) === o.id && g.status !== 'SUPERSEDED' && mk(g.mark_no) === mk(m)).map((g) => ({ id: Number(g.id), label: `${g.drawing_no} Rev ${g.rev} (${g.status})` }));
      sheets.push({ orderId: o.id, po: label, mark: model.mark, drawingNo, revision, model, extras, supersedeFiles, supersedeGens });
      holeSheet.push({
        order: label,
        mark: m,
        drawing_features_before: featBefore,
        part_drawings_before: before.join(' || ') || 'none',
        after: k === 'POST' ? scheduleText(holes, features) : k === 'STRIP' ? 'no holes (mesh strip welded)' : holes ? scheduleText(holes) : 'holes not captured – TO CONFIRM (kept as before, never assumed)',
        change: k === 'POST' ? 'old holes removed; 1 × Ø18 earthing hole + fish-tail + belting welds' : k === 'STRIP' ? 'holes removed' : 'unchanged',
      });
      revSheet.push({
        order: label,
        mark: m,
        drawing: `${drawingNo} Rev ${revision}`,
        status: 'DRAFT – Validated blank',
        replaces: [...supersedeFiles, ...supersedeGens].map((x) => x.label).join(', ') || 'NEW sheet',
        link: apply ? '' : 'will be created',
      });
    }
  }

  // ---------------------------------------------------------------- weld check
  for (const { o, label } of orders) {
    const bp = bomPlans.find((b) => b.orderId === o.id)!;
    const [cap] = await q(`SELECT id, params FROM drawing_captures WHERE order_id = $1 AND params IS NOT NULL ORDER BY id DESC LIMIT 1`, o.id).catch(() => [] as Row[]);
    const params = (cap?.params ?? {}) as Record<string, { value?: unknown } | undefined>;
    const pv = (k: string) => num(params[k]?.value);
    const stored: { where: string; positionsMm: number[] }[] = [];
    for (const f of feats.filter((x) => String(x.kind).toUpperCase() === 'WELD' && (Number(x.order_id) === o.id || libIds.includes(Number(x.drawing_id)))))
      stored.push({ where: `drawing feature ${f.mark_no} row #${f.id}`, positionsMm: String(f.positions ?? '').split(',').map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && String(f.positions ?? '').trim() !== '') });
    for (const f of files.filter((x) => Number(x.order_id) === o.id && x.status === 'CURRENT'))
      for (const m of marksOf(f).filter((x) => (POST_MARKS as readonly string[]).includes(x))) {
        const welds = (modelOf(f, m)?.features ?? []).filter((x) => x.kind === 'WELD');
        if (welds.length) stored.push({ where: `${f.drawing_no} Rev ${f.revision} (${m})`, positionsMm: welds.map((w) => w.positionMm).filter((x): x is number => x != null) });
      }
    const rows = weldCheck({ postLengths: POST_MARKS.map((m) => ({ mark: m, lengthMm: num(bp.newPieces.find((p) => mk(p.mark_no) === m)?.length_mm) })), params: { FENCE_HEIGHT: pv('FENCE_HEIGHT'), WALL_ABOVE_GL: pv('WALL_ABOVE_GL'), EMBED_BELOW_GL: pv('EMBED_BELOW_GL') }, postBottomClearMm: POST_BOTTOM_CLEAR_MM, stored });
    for (const r of rows) {
      weldSheet.push({ order: label, ...r, source: cap ? `drawing capture #${cap.id}` : 'no drawing capture' });
      if (r.result === 'DIFFERS') tbc(label, r.check, `approved ${r.approved}, data ${r.found} – ${r.action}`);
    }
  }

  // ---------------------------------------------------------------- KABJA purchase lines
  type Cancel = { src: 'BO' | 'RM'; id: number; balance: number; label: string; orderId: number; state: Row | null };
  const cancels: Cancel[] = [];
  const bo = (await q(`SELECT b.*, s.id AS state_id, s.purchase_status FROM bo_indent_lines b LEFT JOIN purchase_line_state s ON s.src = 'BO' AND s.line_id = b.id WHERE b.order_id = ANY($1::int[]) ORDER BY b.id`, orderIds).catch(() => [] as Row[])).filter((b) => isKabja(b.mark_no as string, b.description as string, b.spec as string));
  for (const b of bo) {
    const bal = (num(b.order_qty) ?? num(b.qty) ?? 0) - (num(b.received_qty) ?? 0);
    const open = !b.purchase_status && !b.superseded && bal > 0;
    const wo29Line = Number(b.order_id) === wo29.id;
    kabjaSheet.push({ order: nameOf(Number(b.order_id)), where: 'Bought-out indent line', line: `BO #${b.id}`, mark: b.mark_no, item: b.description, qty: num(b.qty), unit: b.unit, ordered_to: b.ordered_to_name ?? '–', order_ref: b.order_ref ?? '–', received: num(b.received_qty), status: b.purchase_status ?? (b.superseded ? 'superseded' : open ? 'OPEN' : 'received'), action: open ? (wo29Line ? (apply ? 'CANCELLED' : 'to cancel') : 'listed only (WO-9: no indent change)') : 'left as it is' });
    if (open && wo29Line) cancels.push({ src: 'BO', id: Number(b.id), balance: bal, label: `BO #${b.id} ${b.description}`, orderId: Number(b.order_id), state: b.state_id ? b : null });
  }
  const rm = (await q(`SELECT l.*, i.indent_no, i.status AS indent_status, i.order_id, s.id AS state_id, s.purchase_status FROM rm_indent_lines l JOIN rm_indents i ON i.id = l.indent_id LEFT JOIN purchase_line_state s ON s.src = 'RM' AND s.line_id = l.id WHERE i.order_id = ANY($1::int[]) ORDER BY l.id`, orderIds).catch(() => [] as Row[])).filter((l) => isKabja(l.for_mark as string, l.section_label as string, l.section_key as string));
  for (const l of rm) {
    const open = !l.purchase_status && l.indent_status !== 'CANCELLED';
    const wo29Line = Number(l.order_id) === wo29.id;
    kabjaSheet.push({ order: nameOf(Number(l.order_id)), where: `RM indent ${l.indent_no} (${l.indent_status})`, line: `RM #${l.id}`, mark: l.for_mark, item: l.section_label ?? l.section_key, qty: num(l.bars), unit: 'bars', ordered_to: `${l.ordered_to_kind}${l.ordered_to_name ? ` ${l.ordered_to_name}` : ''}`, order_ref: l.order_ref ?? '–', received: '–', status: l.purchase_status ?? (open ? 'OPEN' : l.indent_status), action: open ? (wo29Line ? (apply ? 'CANCELLED' : 'to cancel') : 'listed only (WO-9: no indent change)') : 'left as it is' });
    if (open && wo29Line) cancels.push({ src: 'RM', id: Number(l.id), balance: num(l.wt_kg) ?? 0, label: `RM #${l.id} ${l.section_label ?? l.section_key}`, orderId: Number(l.order_id), state: l.state_id ? l : null });
  }
  const enq = await q(`SELECT e.id, e.enquiry_id, e.src, e.line_id, e.item, e.qty_nos FROM purchase_enquiry_lines e WHERE e.item ILIKE '%kabja%' OR e.item ~* 'hinge\\s*1\\s*[x×]\\s*4' ORDER BY e.id`).catch(() => [] as Row[]);
  for (const e of enq) kabjaSheet.push({ order: '–', where: `Purchase enquiry #${e.enquiry_id}`, line: `${e.src} #${e.line_id}`, mark: '–', item: e.item, qty: num(e.qty_nos), unit: 'nos', status: '–', action: 'listed only (follows its indent line)' });
  const si = await q(`SELECT s.id, s.indent_no, s.qty, s.uom, s.status, s.reason, it.name FROM stores_indents s JOIN store_items it ON it.id = s.item_id WHERE s.deleted_at IS NULL AND (it.name ILIKE '%kabja%' OR it.name ~* 'hinge\\s*1\\s*[x×]\\s*4') ORDER BY s.id`).catch(() => [] as Row[]);
  for (const s of si) {
    kabjaSheet.push({ order: '– (stores, no order)', where: `Stores indent ${s.indent_no}`, line: `stores #${s.id}`, mark: '–', item: s.name, qty: num(s.qty), unit: s.uom, status: s.status, action: 'listed only – a stores indent names no order' });
    if (['RAISED', 'ORDERED'].includes(String(s.status))) tbc('WO-29', `Stores indent ${s.indent_no} (${s.name})`, 'open stores indent for the hinge – not linked to an order, not cancelled; confirm if it was raised for WO-29');
  }
  const cb = await q(`SELECT id, buy_no, items, amount, status, order_id FROM purchase_cash_buys WHERE deleted_at IS NULL AND (items ILIKE '%kabja%' OR items ~* 'hinge\\s*1\\s*[x×]\\s*4') ORDER BY id`).catch(() => [] as Row[]);
  for (const c of cb) kabjaSheet.push({ order: c.order_id ? nameOf(Number(c.order_id)) : '–', where: `Local / cash purchase ${c.buy_no}`, line: `cash #${c.id}`, mark: '–', item: c.items, qty: '–', unit: '–', status: c.status, action: 'listed only (a bill, not an indent)' });
  if (!kabjaSheet.length) kabjaSheet.push({ order: 'both', where: 'bought-out / RM indent lines, purchase enquiries, stores indents, local / cash purchases', action: 'NOTHING FOUND for KABJA / hinge 1x4 inch' });
  const kabjaNos = bo.filter((b) => Number(b.order_id) === wo29.id).reduce((a, b) => a + (num(b.qty) ?? 0), 0);
  if (kabjaNos !== EXPECT_KABJA_NOS) tbc('WO-29', 'KABJA purchase quantity', `bought-out indent lines for KABJA on WO-29 = ${kabjaNos} nos (expected ${EXPECT_KABJA_NOS} = 33 sets × 2)`);

  // ---------------------------------------------------------------- WO-9 open items (listed only)
  {
    const bp = bomPlans.find((b) => b.orderId === wo9.id)!;
    const supply = await q(`SELECT regexp_replace(upper(mark_no), '\\s+', '', 'g') AS m, kind, sum(pcs)::int AS pcs FROM order_mark_supply WHERE order_id = $1 AND active GROUP BY 1, 2`, wo9.id).catch(() => [] as Row[]);
    const sup = (m: string, k: string) => Number(supply.find((s) => s.m === m && s.kind === k)?.pcs ?? 0);
    const marks = new Set([...bp.newPieces.map((p) => mk(p.mark_no)), ...Object.keys(WO9_EXPECT_OPEN).map(mk)]);
    for (const m of marks) {
      const p = bp.newPieces.find((x) => mk(x.mark_no) === m);
      const total = num(p?.total_qty) ?? 0;
      const open = Math.max(0, total - sup(m, 'SUPPLIED'));
      const exp = Object.entries(WO9_EXPECT_OPEN).find(([k]) => mk(k) === m)?.[1] ?? null;
      if (!open && exp == null) continue;
      wo9Sheet.push({ mark: p?.mark_no ?? m, bom_total_qty: total, supplied_recorded: sup(m, 'SUPPLIED'), short_supply_recorded: sup(m, 'SHORT_SUPPLY'), open_qty: open, expected_open: exp ?? '–', result: exp == null ? 'open (not in the brief)' : exp === open ? 'as expected' : 'DIFFERS', action: 'listed only – no production / dispatch / stock / indent change on WO-9' });
      if (exp != null && exp !== open) tbc('WO-9', `Open ${p?.mark_no ?? m}`, `open ${open} (BOM ${total} − supplied ${sup(m, 'SUPPLIED')}), expected ${exp}`);
    }
  }

  // ---------------------------------------------------------------- summary
  summary.unshift({ item: apply ? 'APPLIED' : 'DRY RUN – planned changes, nothing written', value: `${REASON}; ${ASSAM_DRG} Rev ${ASSAM_DRG_REV} (${APDCL_LETTER})` });
  for (const b of bomPlans) summary.push({ item: `${b.label} BOM`, value: `latest upload #${b.latest.id} "${b.latest.file_name}" (Rev ${b.curRev ?? '?'}, ${b.latest.status}, ${b.pieces.length} lines) → new Rev ${b.newRev} (DRAFT, "${REV_NOTE}"): ${b.changes.length} line(s) changed / added, ${b.dropIds.length} KABJA line(s) not copied${b.rev3 ? `; Rev 3 = upload #${b.rev3.id}` : '; no Rev 3 upload'}` });
  summary.push({ item: 'Hole / feature rows', value: `${delRows.length} to delete (${delRows.filter((f) => String(f.kind).toUpperCase() === 'HOLE').length} hole rows), ${addRows.length} to add` });
  summary.push({ item: 'Production drawings', value: sheets.map((s) => `${s.po} ${s.mark} Rev ${s.revision}`).join(', ') });
  summary.push({ item: 'KABJA purchase lines', value: `${kabjaSheet.filter((k) => k.line).length} found, ${cancels.length} open on WO-29 to cancel` });
  summary.push({ item: 'Weld check', value: `${weldSheet.filter((w) => w.result === 'DIFFERS').length} value(s) differ – see "Weld check"` });
  summary.push({ item: 'Not done', value: 'nothing validated / released; no production, dispatch, stock change; WO-9 indent lines untouched; production gate: the marks wait for Satya\'s validation of the new sheets' });
  summary.push({ item: 'TO CONFIRM', value: `${confirm.length} point(s) – sheet "TO CONFIRM"` });
  const report = (): JobReport => ({
    Summary: summary,
    'BOM rows before - after': bomSheet,
    'Hole - feature schedule': holeSheet,
    'Feature rows': featureRowsSheet,
    'Drawing revisions': revSheet,
    'Weld check': weldSheet,
    'Hinge KABJA indent lines': kabjaSheet,
    'WO-9 open items': wo9Sheet,
    'TO CONFIRM': confirm,
    ...(applied.length ? { Applied: applied } : {}),
  });

  if (!apply) {
    // The sheets as PDFs in the run's files (review only, nothing on an order).
    if (ctx.saveFile)
      for (const s of sheets) {
        try {
          await ctx.saveFile(`${s.drawingNo.replace(/\//g, '_')}_R${s.revision}_preview.pdf`, await sheetPdf(s));
        } catch (e) {
          confirm.push({ order: s.po, item: `${s.drawingNo} preview`, to_confirm: `PDF not made: ${(e as Error).message}` });
        }
      }
    return report();
  }

  // ---------------------------------------------------------------- apply
  const by = user!.name;
  const { recheckUpload } = await import('@/modules/bom/server/mutations');
  const reasoned = (v: unknown) => JSON.stringify({ ...(v && typeof v === 'object' ? (v as object) : { value: v }), job: JOB, reason: REASON }).slice(0, 5000);
  type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
  const log = (tx: Tx | typeof prisma, tableName: string, recordId: number, fieldName: string, oldValue: unknown, newValue: unknown) =>
    tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue: oldValue == null ? null : typeof oldValue === 'string' ? oldValue : JSON.stringify(oldValue).slice(0, 4000), newValue: reasoned(newValue), userId: user!.id || null, userName: by } });
  const cols = async (t: string) => (await q<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, t)).map((x) => x.c);
  const qi = (c: string) => `"${c}"`;
  const upCols = (await cols('bom_uploads')).filter((c) => c !== 'id');
  const pcCols = (await cols('bom_pieces')).filter((c) => c !== 'id' && c !== 'upload_id');
  const pvCols = (await cols('part_validations').catch(() => [] as string[])).filter((c) => c !== 'id' && c !== 'bom_upload_id' && c !== 'bom_piece_id' && c !== 'remark');
  const SETTABLE = new Set(['description', 'section', 'section_key', 'length_mm', 'qty_per_set', 'kg_per_m', 'unit_wt_kg', 'total_qty', 'total_wt_kg', 'raw', 'issues']);

  // 6. BOM Rev 5 per order.
  for (const b of bomPlans) {
    const res = await prisma.$transaction(
      async (tx) => {
        await tx.$queryRawUnsafe(`SELECT id FROM orders WHERE id = $1 FOR UPDATE`, b.orderId);
        const [cur] = await tx.$queryRawUnsafe<{ id: number }[]>(`SELECT id FROM bom_uploads WHERE order_id = $1 ORDER BY id DESC LIMIT 1`, b.orderId);
        if (Number(cur?.id) !== Number(b.latest.id)) throw new Error(`${b.label}: the BOM changed since the report (latest upload #${cur?.id}) – run the dry run again.`);
        const fileName = `Rev ${b.newRev} – ${REV_NOTE} – from Rev ${b.curRev ?? '?'} ${String(b.latest.file_name ?? '')}`.slice(0, 255);
        const over: Record<string, string> = { file_name: '$2::text', row_count: '$3::int', status: `'DRAFT'`, uploaded_by_id: '$4::int', uploaded_by_name: '$5::text', confirmed_by_id: 'NULL', confirmed_by_name: 'NULL', confirmed_at: 'NULL', override_note: 'NULL', created_at: 'now()' };
        const [nu] = await tx.$queryRawUnsafe<{ id: number }[]>(
          `INSERT INTO bom_uploads (${upCols.map(qi).join(', ')}) SELECT ${upCols.map((c) => over[c] ?? qi(c)).join(', ')} FROM bom_uploads WHERE id = $1 RETURNING id`,
          b.latest.id, fileName, b.newPieces.length, user!.id, by,
        );
        const newId = Number(nu.id);
        const idMap = new Map<number, number>();
        const copy = async (fromId: number) => {
          const [np] = await tx.$queryRawUnsafe<{ id: number }[]>(`INSERT INTO bom_pieces (upload_id, ${pcCols.map(qi).join(', ')}) SELECT $2::int, ${pcCols.map(qi).join(', ')} FROM bom_pieces WHERE id = $1 RETURNING id`, fromId, newId);
          return Number(np.id);
        };
        for (const p of b.pieces) if (!b.dropIds.includes(Number(p.id))) idMap.set(Number(p.id), await copy(Number(p.id)));
        const maxRow = Math.max(0, ...b.pieces.map((p) => num(p.row_no) ?? 0));
        let extra = 0;
        for (const c of b.changes) {
          const id = c.oldId != null ? idMap.get(c.oldId)! : await copy(c.fromRev3Id!);
          const entries = Object.entries(c.set).filter(([k]) => SETTABLE.has(k));
          if (c.fromRev3Id) entries.push(['row_no', maxRow + ++extra], ['order_id', b.orderId], ['sets', b.sets]);
          if (entries.length) await tx.$executeRawUnsafe(`UPDATE bom_pieces SET ${entries.map(([k], i) => `${qi(k)} = $${i + 2}${k === 'raw' ? '::jsonb' : ''}`).join(', ')} WHERE id = $1`, id, ...entries.map(([k, v]) => (k === 'raw' ? JSON.stringify(v) : v)));
          await log(tx, 'bom_pieces', id, 'ALL_FIELDS', c.oldId != null ? { fromLine: c.oldId, ...c.before } : 'NONE (New Record)', { po: b.label, upload: newId, mark: c.mark, ...c.after });
        }
        await recheckUpload(tx, newId);
        let carried = 0;
        const changed = new Set(b.changes.map((c) => c.oldId));
        const hasPv = (await tx.$queryRawUnsafe<{ t: string | null }[]>(`SELECT to_regclass('part_validations')::text AS t`))[0]?.t;
        if (hasPv && pvCols.length)
          for (const [oldId, nid] of idMap) {
            if (changed.has(oldId)) continue;
            carried += await tx.$executeRawUnsafe(
              `INSERT INTO part_validations (bom_upload_id, bom_piece_id, remark, ${pvCols.map(qi).join(', ')})
               SELECT $2::int, $3::int, concat_ws(' | ', nullif(remark, ''), $4::text), ${pvCols.map(qi).join(', ')} FROM part_validations WHERE bom_piece_id = $1
               AND NOT EXISTS (SELECT 1 FROM part_validations x WHERE x.bom_piece_id = $3)`,
              oldId, newId, nid, `Carried from line #${oldId} (unchanged) – ${JOB}`,
            );
          }
        await log(tx, 'bom_uploads', newId, 'ALL_FIELDS', `Rev ${b.curRev ?? '?'} = upload #${b.latest.id} (kept as history)`, { po: b.label, rev: b.newRev, note: REV_NOTE, status: 'DRAFT', copied: idMap.size, changed: b.changes.map((c) => c.mark), notCopied: b.dropIds, validationsCarried: carried });
        return { newId, carried };
      },
      { timeout: 120_000, maxWait: 15_000 },
    );
    applied.push({ step: '6. BOM', order: b.label, result: `Rev ${b.newRev} = upload #${res.newId} (DRAFT, not validated): ${b.changes.length} line(s) changed / added, ${b.dropIds.length} KABJA line(s) not copied, ${res.carried} line validation(s) carried; upload #${b.latest.id} kept as history` });
  }

  // 1 / 3. Feature rows.
  await prisma.$transaction(
    async (tx) => {
      for (const f of delRows) {
        await tx.$executeRawUnsafe(`DELETE FROM drawing_features WHERE id = $1`, Number(f.id));
        await log(tx, 'drawing_features', Number(f.id), 'DELETED', { mark: f.mark_no, kind: f.kind, positions: f.positions, dia: num(f.dia_mm), gauge: num(f.offset_mm), source: f.source, drawingId: f.drawing_id ?? null, orderId: f.order_id ?? null }, { deleted: true });
      }
      for (const a of addRows) {
        const made = await tx.drawingFeature.create({
          data: {
            drawingId: a.drawingId,
            ...(a.orderId ? { orderId: a.orderId } : {}),
            markNo: a.mark,
            kind: a.spec.kind,
            positions: a.spec.positions,
            diaMm: a.spec.diaMm,
            offsetMm: a.spec.offsetMm,
            face: a.spec.face,
            count: a.spec.count,
            bendAngle: a.spec.bendAngle,
            weldType: a.spec.weldType,
            weldLength: a.spec.weldLength,
            source: a.spec.source,
            toConfirm: a.spec.toConfirm,
            note: a.spec.note.slice(0, 300),
            createdByName: by,
          },
          select: { id: true },
        });
        await log(tx, 'drawing_features', made.id, 'ALL_FIELDS', 'NONE (New Record)', { mark: a.mark, scope: a.drawingId ? `library #${a.drawingId}` : nameOf(Number(a.orderId)), ...a.spec });
      }
    },
    { timeout: 60_000, maxWait: 10_000 },
  );
  applied.push({ step: '1. Features', order: 'both', result: `${delRows.length} feature row(s) deleted, ${addRows.length} added` });

  // 5. KABJA purchase lines of WO-29: cancelled (status, never deleted).
  for (const c of cancels) {
    const data = { purchaseStatus: 'CANCELLED', closeQty: c.balance, closeReason: `${REASON}: bought-out KABJA (hinge 1x4 inch) kept out of the BOM`, closeBasis: `Admin – maintenance ${JOB}`, closedByName: by, closedAt: new Date(), closeReqStatus: null, closeReqReason: null, closeReqByName: null, closeReqAt: null };
    const s = await prisma.purchaseLineState.upsert({ where: { src_lineId: { src: c.src, lineId: c.id } }, create: { src: c.src, lineId: c.id, ...data }, update: data });
    await log(prisma, 'purchase_line_state', s.id, 'purchase_status', c.state ? String(c.state.purchase_status ?? 'open') : 'NONE (New Record)', { line: c.label, purchaseStatus: 'CANCELLED', balance: c.balance });
    applied.push({ step: '5. KABJA', order: nameOf(c.orderId), result: `${c.label} – CANCELLED (balance ${c.balance})` });
  }

  // 6. Production drawings (S3 + drawing_files, DRAFT, not validated); older single-mark sheets superseded.
  const { putObject } = await import('@/lib/s3');
  const tag = Date.now().toString(36);
  for (const s of sheets) {
    const bytes = await sheetPdf(s);
    const fileName = `${s.drawingNo.replace(/\//g, '_')}_R${s.revision}.pdf`;
    const k = `drawing-files/order-${s.orderId}/${tag}_${fileName}`;
    await putObject(k, bytes, 'application/pdf');
    const f = await prisma.drawingFile.create({
      data: {
        kind: 'PRODUCTION', orderId: s.orderId, approvedDrawingId: null, drawingNo: s.drawingNo, basisDrawingNo: ASSAM_DRG, revision: String(s.revision), sheet: null, marks: s.mark, fileName, s3Key: k, mimeType: 'application/pdf', sizeBytes: bytes.length,
        status: 'CURRENT', source: 'UPLOAD', uploadedById: user!.id, uploadedByName: by,
        meta: JSON.parse(JSON.stringify({ assamDrg: { job: JOB, reason: REASON, approved: `${ASSAM_DRG} Rev ${ASSAM_DRG_REV}`, letter: APDCL_LETTER, extras: s.extras }, pageMarks: [s.mark], partModel: s.model })),
      },
      select: { id: true },
    });
    await log(prisma, 'drawing_files', f.id, 'ALL_FIELDS', 'NONE (New Record)', { order: s.po, drawingNo: s.drawingNo, revision: s.revision, mark: s.mark, status: 'DRAFT – not validated' });
    for (const x of s.supersedeFiles) {
      await prisma.drawingFile.updateMany({ where: { id: x.id, status: 'CURRENT' }, data: { status: 'SUPERSEDED', supersededById: f.id } });
      await log(prisma, 'drawing_files', x.id, 'status', `CURRENT (${x.label})`, { status: 'SUPERSEDED', supersededById: f.id, by: `${s.drawingNo} Rev ${s.revision}` });
    }
    for (const g of s.supersedeGens) {
      await prisma.generatedDrawing.updateMany({ where: { id: g.id, status: { not: 'SUPERSEDED' } }, data: { status: 'SUPERSEDED', supersededAt: new Date() } });
      await log(prisma, 'generated_drawings', g.id, 'status', g.label, { status: 'SUPERSEDED', by: `${s.drawingNo} Rev ${s.revision} (file #${f.id})` });
    }
    const r = revSheet.find((x) => x.order === s.po && mk(x.mark) === mk(s.mark));
    if (r) r.link = `/api/drawings/open?id=${f.id}`;
    applied.push({ step: '6. Drawing', order: s.po, result: `${s.drawingNo} Rev ${s.revision} (file #${f.id}, DRAFT, not validated)${s.supersedeFiles.length + s.supersedeGens.length ? ` – superseded ${[...s.supersedeFiles, ...s.supersedeGens].map((x) => x.label).join(', ')}` : ''}`, link: `/api/drawings/open?id=${f.id}` });
  }
  return report();
}

/** One sheet: page 1 production drawing (hole / feature schedule), page 2 3D view + production stages. */
async function sheetPdf(s: SheetPlan): Promise<Buffer> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const { renderGeneratedDrawingPdf } = await import('@/lib/fabdrawing/partAssembly');
  const { addA3, renderStagePage } = await import('@/lib/fabdrawing/fencingSheets');
  const doc = await PDFDocument.load(await renderGeneratedDrawingPdf(s.model));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  renderStagePage(addA3(doc, font, bold), s.model, s.extras);
  doc.setTitle(`${s.drawingNo} Rev R${s.revision}`);
  return Buffer.from(await doc.save());
}

/** Undo of ASSAM_DRG_1412 (inside undoRun's transaction). */
export async function undoAssamDrg(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const done: string[] = [];
  const logged = async (t: string, extra = '') => (await c.query<{ id: number }>(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 ${extra}`, [t, runUser])).rows.map((x) => Number(x.id));
  // BOM revisions of the run (pieces with them) + carried line validations.
  const ups = (await c.query<{ id: number }>('SELECT id FROM bom_uploads WHERE uploaded_by_name = $1', [runUser])).rows.map((x) => x.id);
  if (ups.length) {
    const pv = (await c.query("SELECT to_regclass('part_validations') AS t")).rows[0]?.t ? await c.query('DELETE FROM part_validations WHERE bom_upload_id = ANY($1::int[])', [ups]) : { rowCount: 0 };
    const du = await c.query('DELETE FROM bom_uploads WHERE id = ANY($1::int[])', [ups]);
    done.push(`${du.rowCount} BOM revision(s) (with their lines) and ${pv.rowCount} carried line validation(s) deleted`);
  }
  // Sheets: superseded ones back, the run's files deleted.
  const bdf = bk('drawing_files');
  const sup = await logged('drawing_files', "AND field_name = 'status'");
  const back = bdf && sup.length ? ((await c.query(`UPDATE drawing_files x SET status = b.status, superseded_by_id = b.superseded_by_id FROM ${bdf} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [sup])).rowCount ?? 0) : 0;
  const df = await c.query('DELETE FROM drawing_files WHERE uploaded_by_name = $1', [runUser]);
  const bgd = bk('generated_drawings');
  const gids = await logged('generated_drawings', "AND field_name = 'status'");
  const gb = bgd && gids.length ? ((await c.query(`UPDATE generated_drawings x SET status = b.status, superseded_at = b.superseded_at FROM ${bgd} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [gids])).rowCount ?? 0) : 0;
  done.push(`${df.rowCount} drawing file(s) deleted, ${back} superseded sheet(s) and ${gb} generated drawing(s) current again`);
  // Feature rows: the run's rows deleted, the deleted ones back from the copy.
  const fe = await c.query('DELETE FROM drawing_features WHERE created_by_name = $1', [runUser]);
  const bfe = bk('drawing_features');
  const fids = await logged('drawing_features', "AND field_name = 'DELETED'");
  const fb = bfe && fids.length ? ((await c.query(`INSERT INTO drawing_features SELECT b.* FROM ${bfe} b WHERE b.id = ANY($1::int[]) AND NOT EXISTS (SELECT 1 FROM drawing_features x WHERE x.id = b.id)`, [fids])).rowCount ?? 0) : 0;
  done.push(`${fe.rowCount} feature row(s) deleted, ${fb} restored`);
  // Purchase line states: new rows deleted, changed rows back from the copy.
  const added = await logged('purchase_line_state', "AND old_value = 'NONE (New Record)'");
  const changed = (await logged('purchase_line_state', "AND old_value IS DISTINCT FROM 'NONE (New Record)'")).filter((id) => !added.includes(id));
  const pd = added.length ? ((await c.query('DELETE FROM purchase_line_state WHERE id = ANY($1::int[])', [added])).rowCount ?? 0) : 0;
  const bps = bk('purchase_line_state');
  const pb = bps && changed.length ? ((await c.query(`UPDATE purchase_line_state x SET purchase_status = b.purchase_status, close_qty = b.close_qty, close_reason = b.close_reason, close_basis = b.close_basis, closed_by_name = b.closed_by_name, closed_at = b.closed_at, close_req_status = b.close_req_status, close_req_reason = b.close_req_reason, close_req_by_name = b.close_req_by_name, close_req_at = b.close_req_at FROM ${bps} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [changed])).rowCount ?? 0) : 0;
  done.push(`${pd + pb} KABJA purchase line cancellation(s) undone`);
  return done.join('; ');
}
