// PD_FEATURES_1312 (Puja 13-12-2026, Lanarsy PO 112 / CEE-000532): the holes, slots, bends and welds of the part
// drawings uploaded on an order (kind PRODUCTION, source UPLOAD – e.g. "CB-CEE-000532_PD-L1_part-drawings_R1.pdf", made
// from the old LIL/SBPDCL part drawings 354DM / 701A DM, "For approval") were never in drawing_features, so the job
// cards of those marks showed cutting only and the generated part drawings were plain bars.
//  Step 1 = one AI read per uploaded part-drawing file (cached by file hash in drawing_ai_extracts, never read twice;
//           dry run = cached reading only, no AI call): per listed mark only what the sheet shows (holes / slots with
//           dia, face, position from end A, gauge; bends; welds). Nothing invented.
//  Step 2 = the features go to drawing_features on the mark's approved drawing (library row by the BOM line's drawing
//           no.), source REFERENCE (earlier drawing, not the approved SBPDCL sheet), every row TO CONFIRM ("HO confirms
//           on the first-off piece"). A mark used for two pieces of one drawing (R03 = 385 mm bracket + 75 mm flat) is
//           stored as "<mark>-<length>". A mark that already has feature rows on that drawing is left as it is.
//  Step 3 = open card lines (DRAFT / RELEASED plans, line and card not closed, no later stage entered) of those marks get
//           the drawing's stages (punching / drilling / notching / bending / welding) in shop order, the route hold
//           cleared and the uploaded part drawing as their part drawing; their cards get the missing card operations.
//           Closed lines (cutting done) are listed: their holes / bends are still to be planned.
//  Step 4 = kgm=<bom piece id>|… : those BOM lines get the section-master kg/m (client typo, e.g. HT-007 R03 75 mm
//           ISMC 75X40 typed 3.14) and their unit / total weight from it.
//  Undo   = feature rows of the run deleted; card lines, card operations and BOM lines back from the run's copy;
//           operations the run added deleted. The AI reading stays cached.
import type { Prisma as PrismaNS } from '@prisma/client';
import type { Client as PgClient } from 'pg';
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { poNoKey } from '@/lib/orders/poNumber';
import { cutStep, splitMark, stepsFromFeatures, type FeatureRow } from '@/lib/planning/jobSteps';
import { CUT_STAGES, orderRoute, stageLabel } from '@/lib/planning/prodStages';
import { opSequence } from '@/lib/planning/weldRoute';
import type { Operation } from '@/lib/planning/machines';
import { drawingKey } from '@/lib/drawingmap/mapping';
import { SHEET_FEATURE_SCHEMA, sheetAnswerToFeatures, type SheetAnswer } from '@/lib/fabdrawing/sheetFeatures';

export const PD_FEATURES_JOB = 'PD_FEATURES_1312';
export const PD_FEATURES_LABEL =
  'Holes / bends / welds from the part drawings uploaded on an order into the job cards (Puja 13-12-2026, Lanarsy PO 112 first). Step 1: one AI read per uploaded part-drawing file (cached by hash, dry run = no AI call). Step 2: features saved on the mark\'s approved drawing (source Reference, every row To confirm – HO confirms on the first-off). Step 3: open card lines of those marks get punching / drilling / notching / bending / welding in shop order, the hold cleared and the uploaded part drawing linked; cards get the missing operations; closed lines listed. Step 4 (kgm=<BOM line id>|…): BOM line kg/m to the section master (client typo). Undo = features removed, card lines / operations / BOM lines back.';
export const PD_FEATURES_INPUT_HELP = 'po=<PO no.>|<PO no.> (required) – orders whose uploaded part drawings are read. reopen=1 – closed card lines (cutting done) whose holes / bends were never on the route open again with those stages. kgm=<BOM line id>|<id> – BOM lines whose kg/m goes to the section master value.';

type Row = Record<string, unknown>;
const up = (s: string | null | undefined) => String(s ?? '').trim().toUpperCase();
const r3 = (v: number) => Math.round(v * 1000 + 1e-6) / 1000;
const CACHE_KEY = (hash: string) => `pdfeat1:${hash}`;

function prompt(marks: { markNo: string; description: string | null; section: string | null; lengthMm: number | null }[]): string {
  const list = marks.map((m) => `${m.markNo} | ${m.description ?? ''} | ${m.section ?? ''} | ${m.lengthMm ?? ''} mm`).join('\n');
  return `This PDF is a set of PART DRAWINGS, one part per page. Each page header reads "PART DRAWING <drawing no.> / <mark>" with "<member> · <section> · <length> mm" below it, and a feature table (Feature | Face | From left end | Gauge | Source) plus a FINAL VIEW note.
The parts to read (full mark = <drawing no.>/<mark>[-<length>] | member | section | cut length):
${list}

For EACH part above find its page (same drawing no., mark AND cut length) and return markNo exactly as listed, with:
- one HOLE row per table row "Ø<d>": diaMm = d, positionsMm = [From left end], offsetMm = Gauge, face = Face (e.g. "legA", "web", "flange", "flat").
- one SLOT row per table row "Ø<d>×<l> slot": diaMm = d, note = "<d>x<l> slot", positionsMm, offsetMm, face.
- BEND when the page shows bending ("Bending – see final view", "Bends 4 × 90°", "76° bend"): count = number of bends, bendAngle in degrees, note = the final-view text.
- WELD when the page shows welding ("Welding – see final view", "weld all round, 6 mm", "welded to …"): weldSize if given, note = what is welded to what.
- NOTCH only when a notch / cope is shown.
Rules: read only what is printed; never calculate or invent a value. A plain piece with no holes, bends or welds = no features. sure = false for every row (these drawings are "For approval"). Do not return parts that are not listed.`;
}

export async function runPdFeatures1312(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const { prisma } = await import('@/lib/prisma');
  const { getObject } = await import('@/lib/s3');
  const { geminiJson } = await import('@/lib/gemini');
  const { sha256 } = await import('@/lib/accounts/aiCache');
  const { sectionMachineMap } = await import('@/modules/production/server/sectionMachines');
  const { mappedMachine } = await import('@/lib/factory/machineTypeBoard');
  const { Prisma } = await import('@prisma/client');

  const input = ctx.input ?? {};
  const poKeys = String(input.po ?? '').split('|').map((s) => poNoKey(s)).filter(Boolean);
  if (!poKeys.length) throw new Error('Type po=<PO no.> in the job box.');
  const reopen = /^(1|yes|true)$/i.test(String(input.reopen ?? ''));
  const kgmIds = String(input.kgm ?? '').split('|').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);

  const all = await prisma.order.findMany({ select: { id: true, poNumber: true, docketNo: true } });
  const orders = all.filter((o) => poKeys.includes(poNoKey(o.poNumber)));
  const log = (tx: PrismaNS.TransactionClient | typeof prisma, tableName: string, recordId: number, fieldName: string, oldValue: string | null, newValue: unknown) =>
    tx.editLog.create({ data: { tableName, recordId, fieldName, oldValue, newValue: (typeof newValue === 'string' ? newValue : JSON.stringify(newValue)).slice(0, 4000), userId: user!.id || null, userName: user!.name } });

  const fileRows: Row[] = [];
  const markRows: Row[] = [];
  const lineRows: Row[] = [];
  const bomRows: Row[] = [];
  let aiReads = 0;
  let featuresSaved = 0;
  let linesUpdated = 0;
  let opsAdded = 0;
  let opsIncreased = 0;
  let superseded = 0;
  const supRows: Row[] = [];

  const masters = await prisma.approvedDrawing.findMany({ where: { status: 'APPROVED' }, orderBy: { id: 'desc' }, select: { id: true, drawingNo: true } });
  const masterOf = (no: string | null) => (no ? (masters.find((m) => drawingKey(m.drawingNo) === drawingKey(no)) ?? null) : null);
  const machines = await prisma.machine.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }], select: { id: true, code: true, operation: true } });
  const secMap = await sectionMachineMap(prisma).catch(() => new Map<string, number>());

  for (const o of orders) {
    const upl = await prisma.bomUpload.findFirst({ where: { orderId: o.id }, orderBy: { id: 'desc' }, select: { id: true } });
    if (!upl) continue;
    const pieces = await prisma.bomPiece.findMany({ where: { uploadId: upl.id, scopeRemoved: false, clientSupply: false }, select: { id: true, markNo: true, description: true, section: true, sectionKey: true, lengthMm: true, raw: true } });
    // BOM marks: full mark (upper) -> drawing, short mark, length, feature key.
    type BM = { full: string; drawingNo: string | null; mark: string; lengthMm: number | null; sectionKey: string | null; description: string | null; section: string | null };
    const bm = new Map<string, BM>();
    for (const p of pieces) {
      if (!p.markNo) continue;
      const hint = (p.raw as Record<string, unknown> | null)?.Drawing;
      const s = splitMark(p.markNo, p.lengthMm, typeof hint === 'string' ? hint : null);
      bm.set(up(p.markNo), { full: up(p.markNo), drawingNo: s.drawingNo, mark: s.mark, lengthMm: p.lengthMm, sectionKey: p.sectionKey, description: p.description, section: p.section });
    }
    const lengthsOf = new Map<string, Set<number>>();
    for (const m of bm.values()) if (m.drawingNo && m.lengthMm) lengthsOf.set(`${drawingKey(m.drawingNo)}|${m.mark}`, (lengthsOf.get(`${drawingKey(m.drawingNo)}|${m.mark}`) ?? new Set()).add(m.lengthMm));
    const featKey = (m: BM) => ((lengthsOf.get(`${drawingKey(m.drawingNo ?? '')}|${m.mark}`)?.size ?? 0) > 1 ? `${m.mark}-${m.lengthMm}` : m.mark);

    // ------------------------------------------------------------ steps 1 + 2: uploaded part drawings -> features
    const files = await prisma.drawingFile.findMany({ where: { orderId: o.id, kind: 'PRODUCTION', source: 'UPLOAD', status: 'CURRENT', marks: { not: null } }, orderBy: { id: 'desc' }, select: { id: true, fileName: true, s3Key: true, marks: true, mimeType: true } });
    const fileOfMark = new Map<string, number>();
    const done = new Set<string>();
    for (const f of files) {
      const listed = String(f.marks ?? '').split(',').map(up).filter((k) => bm.has(k) && !done.has(k));
      const row: Row = { Order: o.poNumber, File: f.fileName, 'Marks on file': listed.length, 'AI read': '', Features: 0, Note: '' };
      fileRows.push(row);
      if (!listed.length) {
        row.Note = 'no BOM mark of the order listed on the file (or read from a newer file)';
        continue;
      }
      for (const k of listed) fileOfMark.set(k, f.id);
      const obj = await getObject(f.s3Key).catch(() => null);
      if (!obj) {
        row.Note = 'file not found in storage';
        continue;
      }
      const bytes = Buffer.from(obj.body);
      const hash = sha256(bytes);
      const cached = await prisma.drawingAiExtract.findUnique({ where: { sha256: CACHE_KEY(hash) }, select: { capture: true } });
      let ans = (cached?.capture as unknown as SheetAnswer) ?? null;
      row['AI read'] = ans ? 'cached' : apply ? 'read now' : 'needed on apply';
      if (!ans && apply) {
        const marksAsked = listed.map((k) => bm.get(k)!).map((m) => ({ markNo: m.full, description: m.description, section: m.section, lengthMm: m.lengthMm }));
        // Puja 14-12-2026: the file's own type (a JPG sent as PDF got Gemini 400 and stopped the whole run), and one
        // unreadable file is noted and skipped – the other files still go to the job cards.
        const mime = String(f.mimeType || '') || (/\.jpe?g$/i.test(f.fileName) ? 'image/jpeg' : /\.png$/i.test(f.fileName) ? 'image/png' : 'application/pdf');
        const got = await geminiJson<SheetAnswer>({
          files: [{ mimeType: mime, data: bytes, name: f.fileName }],
          prompt: prompt(marksAsked),
          schema: SHEET_FEATURE_SCHEMA,
          thinkingBudget: 0,
          maxOutputTokens: 32768,
          timeoutMs: 300_000,
          purpose: 'part_drawing_features',
          refTable: 'drawing_files',
          refId: f.id,
        }).catch((e) => {
          row.Note = `AI could not read the file – skipped: ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`;
          return null;
        });
        aiReads++;
        if (!got) continue;
        const { data, model } = got;
        ans = data;
        if ((ans?.marks ?? []).length)
          await prisma.drawingAiExtract
            .create({ data: { sha256: CACHE_KEY(hash), fileName: f.fileName.slice(0, 255), s3Key: f.s3Key, mimeType: mime, model, capture: ans as unknown as PrismaNS.InputJsonValue, createdByName: user!.name } })
            .catch(() => null);
      }
      if (!ans) continue;
      const plan = sheetAnswerToFeatures(ans, listed.map((k) => ({ markNo: k, lengthMm: bm.get(k)!.lengthMm })));
      for (const p of plan) {
        const m = bm.get(up(p.markNo))!;
        done.add(m.full);
        const master = masterOf(m.drawingNo);
        const key = featKey(m);
        const mr: Row = { Order: o.poNumber, Mark: m.full, Drawing: m.drawingNo ?? '', 'Saved as': key, Holes: p.features.filter((x) => x.kind === 'HOLE').length, Slots: p.features.filter((x) => x.kind === 'SLOT').length, Bends: p.features.some((x) => x.kind === 'BEND') ? 'yes' : '', Welds: p.features.some((x) => x.kind === 'WELD') ? 'yes' : '', Result: '' };
        markRows.push(mr);
        if (!master) {
          mr.Result = 'no approved drawing library row for this drawing no. – not saved';
          continue;
        }
        if (!p.features.length) {
          mr.Result = p.missing ?? 'no feature on the sheet (plain piece)';
          continue;
        }
        const have = await prisma.drawingFeature.count({ where: { drawingId: master.id, markNo: key } });
        if (have) {
          mr.Result = `${have} feature row(s) already on the drawing – kept`;
          continue;
        }
        if (!apply) {
          mr.Result = `${p.features.length} feature row(s) to save`;
          continue;
        }
        await prisma.$transaction(async (tx) => {
          for (const ft of p.features) {
            const made = await tx.drawingFeature.create({
              data: {
                drawingId: master.id,
                markNo: key,
                kind: ft.kind,
                positions: ft.positionsMm.length ? ft.positionsMm.join(', ') : null,
                diaMm: ft.diaMm,
                offsetMm: ft.offsetMm,
                face: ft.face,
                count: ft.count,
                bendAngle: ft.bendAngle,
                bendRadius: ft.bendRadius,
                weldType: ft.weldType,
                weldSize: ft.weldSize,
                weldLength: ft.weldLength,
                source: 'REFERENCE',
                toConfirm: true,
                note: `${ft.note ? `${ft.note.replace(/ · read from the approved sheet \(AI\) – check/, '')} · ` : ''}from part drawing ${f.fileName} (For approval – HO confirms on the first-off)`.slice(0, 300),
                createdByName: user!.name,
              },
              select: { id: true },
            });
            await log(tx, 'drawing_features', made.id, 'ALL_FIELDS', 'NONE (New Record)', { job: PD_FEATURES_JOB, drawing: master.drawingNo, mark: key, kind: ft.kind, dia: ft.diaMm, positions: ft.positionsMm, file: f.fileName });
            featuresSaved++;
          }
        });
        mr.Result = `${p.features.length} feature row(s) saved (To confirm)`;
      }
      row.Features = plan.reduce((a, p) => a + p.features.length, 0);
    }

    // ------------------------------------------------------------ step 3: open card lines
    const lines = await prisma.planCardLine.findMany({
      where: { orderId: o.id, card: { plan: { status: { in: ['DRAFT', 'RELEASED'] } } } },
      select: { id: true, cardId: true, cardNo: true, markNo: true, cutLengthMm: true, plannedPcs: true, unitWtKg: true, processRoute: true, routeSource: true, routeHold: true, partDrawingFileId: true, status: true, card: { select: { status: true, sectionKey: true } } },
      orderBy: [{ cardId: 'asc' }, { id: 'asc' }],
    });
    const made = lines.length ? await prisma.cardEntry.groupBy({ by: ['cardLineId', 'operation'], where: { cardLineId: { in: lines.map((l) => l.id) } }, _sum: { qtyMade: true } }) : [];
    const madeBy = new Map<number, Record<string, number>>();
    for (const r of made) if (r.cardLineId) madeBy.set(r.cardLineId, { ...(madeBy.get(r.cardLineId) ?? {}), [r.operation]: r._sum.qtyMade ?? 0 });
    type Work = { l: (typeof lines)[number]; next: { op: string; label: string }[]; added: string[]; fileId: number | null; reopen: boolean };
    const work: Work[] = [];
    for (const l of lines) {
      const m = bm.get(up(l.markNo));
      const master = m ? masterOf(m.drawingNo) : null;
      const cur = Array.isArray(l.processRoute) ? (l.processRoute as { op: string; label?: string | null }[]) : [];
      const lr: Row = { Order: o.poNumber, Card: l.cardNo, Mark: l.markNo, 'Planned pcs': l.plannedPcs, 'Route old': cur.map((r) => r.label ?? stageLabel(r.op)).join(' → '), 'Route new': '', Action: '' };
      lineRows.push(lr);
      if (!m || !master) {
        lr.Action = 'no approved drawing for the mark – left';
        continue;
      }
      const rows = await prisma.drawingFeature.findMany({ where: { drawingId: master.id, markNo: { in: [`${m.mark}-${m.lengthMm}`, m.mark] } }, orderBy: { id: 'asc' } });
      const own = rows.filter((r) => r.markNo === `${m.mark}-${m.lengthMm}`);
      const fr: FeatureRow[] = (own.length ? own : rows.filter((r) => r.markNo === m.mark)).map((f) => ({ kind: f.kind, count: f.count, positions: f.positions, diaMm: f.diaMm?.toNumber() ?? null, bendAngle: f.bendAngle?.toNumber() ?? null, weldType: f.weldType, note: f.note }));
      const pend = !apply ? markRows.some((x) => x.Mark === m.full && String(x.Result).includes('to save')) : false;
      if (!fr.length && !pend) {
        lr.Action = 'no features on the drawing yet – left (cutting only)';
        continue;
      }
      if (!fr.length) {
        lr.Action = 'features to be saved on apply – route then updated';
        continue;
      }
      const steps = stepsFromFeatures(l.card.sectionKey, true, fr);
      if (steps.hold) {
        lr.Action = `drawing detail incomplete – ${steps.hold}`;
        continue;
      }
      const cutOp = (cur.find((r) => CUT_STAGES.includes(r.op))?.op ?? cutStep(l.card.sectionKey).op) as Operation;
      const labels = new Map(cur.map((r) => [r.op, r.label ?? stageLabel(r.op)]));
      for (const st of steps.steps) if (!labels.has(st.op)) labels.set(st.op, stageLabel(st.op));
      const nextOps = orderRoute([...cur.map((r) => r.op), ...steps.steps.map((s) => s.op)], cutOp);
      const next = nextOps.map((op) => ({ op, label: labels.get(op) ?? stageLabel(op) }));
      const added = nextOps.filter((op) => !cur.some((r) => r.op === op));
      lr['Route new'] = next.map((r) => r.label).join(' → ');
      if (!added.length) {
        lr.Action = 'route already has the drawing stages';
        continue;
      }
      const mm = madeBy.get(l.id) ?? {};
      const closed = l.status === 'CLOSED' || l.card.status === 'CLOSED';
      if (closed) {
        // reopen=1: the pieces are cut but their holes / bends were never on the route – the line (and its card) open
        // again with the added stages, so Stage entry lists them (cutting stays done).
        const laterDone = added.some((op) => (mm[op] ?? 0) > 0);
        if (!reopen || laterDone) {
          lr.Action = `line / card closed (cutting done) – ${added.map(stageLabel).join(', ')} still to plan for these pieces${reopen ? ' (a stage already entered – left)' : ' (reopen=1 opens it again)'}`;
          continue;
        }
        lr.Action = apply ? '' : `reopen (cutting done) + add ${added.map(stageLabel).join(', ')}`;
        work.push({ l, next, added, fileId: fileOfMark.get(up(l.markNo)) ?? null, reopen: true });
        continue;
      }
      const later = next.find((r) => !CUT_STAGES.includes(r.op) && !added.includes(r.op) && (mm[r.op] ?? 0) > 0 && nextOps.indexOf(r.op as Operation) > Math.min(...added.map((a) => nextOps.indexOf(a as Operation))));
      if (later) {
        lr.Action = `${later.label} already entered – ${added.map(stageLabel).join(', ')} to add by hand if still to do`;
        continue;
      }
      lr.Action = apply ? '' : `add ${added.map(stageLabel).join(', ')}`;
      work.push({ l, next, added, fileId: fileOfMark.get(up(l.markNo)) ?? null, reopen: false });
    }
    if (apply) {
      const byCard = new Map<number, Work[]>();
      for (const w of work) byCard.set(w.l.cardId, [...(byCard.get(w.l.cardId) ?? []), w]);
      for (const [cardId, ws] of byCard) {
        await prisma.$transaction(
          async (tx) => {
            const addPcs = new Map<string, { pcs: number; kg: number | null }>();
            for (const w of ws) {
              const before = { processRoute: w.l.processRoute, routeSource: w.l.routeSource, routeHold: w.l.routeHold, partDrawingFileId: w.l.partDrawingFileId, status: w.l.status };
              await tx.planCardLine.update({ where: { id: w.l.id }, data: { processRoute: w.next as unknown as PrismaNS.InputJsonValue, routeSource: 'DRAWING', routeHold: null, ...(w.fileId ? { partDrawingFileId: w.fileId } : {}), ...(w.reopen ? { status: 'OPEN', closedAt: null } : {}) } });
              await log(tx, 'production_card_line', w.l.id, 'process_route', JSON.stringify(before), { job: PD_FEATURES_JOB, route: w.next, partDrawingFileId: w.fileId, reopened: w.reopen });
              if (w.reopen && w.l.card.status === 'CLOSED') {
                const c = await tx.planCard.findUnique({ where: { id: cardId }, select: { status: true } });
                if (c?.status === 'CLOSED') {
                  await tx.planCard.update({ where: { id: cardId }, data: { status: 'OPEN', closedAt: null } });
                  await log(tx, 'production_card', cardId, 'status', 'CLOSED', { job: PD_FEATURES_JOB, status: 'OPEN', why: 'holes / bends of cut pieces were not on the route' });
                }
              }
              linesUpdated++;
              const r = lineRows.find((x) => x.Card === w.l.cardNo && x.Mark === w.l.markNo);
              if (r) r.Action = `${w.reopen ? 'reopened (cutting done) + ' : ''}added ${w.added.map(stageLabel).join(', ')}`;
              const u = w.l.unitWtKg === null ? null : Number(w.l.unitWtKg);
              for (const op of w.added) {
                const cur = addPcs.get(op) ?? { pcs: 0, kg: 0 };
                addPcs.set(op, { pcs: cur.pcs + w.l.plannedPcs, kg: cur.kg === null || u === null ? null : r3(cur.kg + u * w.l.plannedPcs) });
              }
            }
            const ops = await tx.cardOperation.findMany({ where: { cardId }, orderBy: { sequence: 'asc' } });
            for (const [op, v] of addPcs) {
              const have = ops.find((x) => x.operation === op);
              if (have) {
                const newKg = have.plannedKg === null || v.kg === null ? null : r3(Number(have.plannedKg) + v.kg);
                await tx.cardOperation.update({ where: { id: have.id }, data: { plannedPcs: have.plannedPcs + v.pcs, plannedKg: newKg } });
                await log(tx, 'card_operation', have.id, 'planned_pcs', String(have.plannedPcs), { job: PD_FEATURES_JOB, plannedPcs: have.plannedPcs + v.pcs, plannedKg: newKg });
                opsIncreased++;
              } else {
                const mch = mappedMachine(ws[0].l.card.sectionKey, op, secMap, machines) ?? machines.find((x) => x.operation === op) ?? null;
                const row = await tx.cardOperation.create({ data: { cardId, cardNo: ws[0].l.cardNo, operation: op, machineId: mch?.id ?? null, machineCode: mch?.code ?? null, sequence: 99, plannedPcs: v.pcs, plannedKg: v.kg } });
                await log(tx, 'card_operation', row.id, 'ALL_FIELDS', 'NONE (New Record)', { job: PD_FEATURES_JOB, card: ws[0].l.cardNo, operation: op, machine: mch?.code ?? null, plannedPcs: v.pcs });
                ops.push(row);
                opsAdded++;
              }
            }
            const order = opSequence(ops.map((x) => x.operation));
            for (const x of ops) {
              const seq = order.indexOf(x.operation) + 1;
              if (seq > 0 && seq !== x.sequence) {
                await tx.cardOperation.update({ where: { id: x.id }, data: { sequence: seq } });
                await log(tx, 'card_operation', x.id, 'sequence', String(x.sequence), String(seq));
              }
            }
          },
          { timeout: 60_000, maxWait: 10_000 },
        );
      }
    }

    // ------------------------------------------------------------ step 3b: plain generated part drawings superseded
    // A generated part drawing (CURRENT) whose every mark is on an uploaded part drawing with holes / bends now opens
    // that drawing instead (status SUPERSEDED, superseded_by = the uploaded file) – no plain bar on the shop floor.
    const gens = await prisma.drawingFile.findMany({ where: { orderId: o.id, kind: 'PRODUCTION', source: 'GENERATED', status: 'CURRENT' }, select: { id: true, drawingNo: true, marks: true } });
    for (const g of gens) {
      const gm = String(g.marks ?? '').split(',').map(up).filter((k) => bm.has(k)); // short aliases ("R01") ignored
      const target = gm.length ? fileOfMark.get(gm[0]) : undefined;
      const covered = !!target && gm.every((k) => fileOfMark.get(k) === target && markRows.some((r) => r.Mark === k && /saved|already on the drawing|to save/.test(String(r.Result))));
      const sr: Row = { Order: o.poNumber, 'Generated drawing': g.drawingNo, Marks: gm.length, Action: '' };
      supRows.push(sr);
      if (!covered) {
        sr.Action = gm.length ? 'kept – not every mark is on an uploaded part drawing with features' : 'kept – no marks';
        continue;
      }
      if (!apply) {
        sr.Action = `to supersede by uploaded file #${target}`;
        continue;
      }
      await prisma.$transaction(async (tx) => {
        await tx.drawingFile.update({ where: { id: g.id }, data: { status: 'SUPERSEDED', supersededById: target! } });
        await log(tx, 'drawing_files', g.id, 'status', 'CURRENT', { job: PD_FEATURES_JOB, status: 'SUPERSEDED', supersededById: target, why: 'plain bar – the uploaded part drawing has the holes / bends' });
      });
      sr.Action = `superseded by uploaded file #${target}`;
      superseded++;
    }

    // ------------------------------------------------------------ step 4: kg/m typo on named BOM lines
    for (const id of kgmIds) {
      const p = await prisma.bomPiece.findFirst({ where: { id, orderId: o.id }, select: { id: true, rowNo: true, markNo: true, sectionKey: true, lengthMm: true, totalQty: true, kgPerM: true, unitWtKg: true, totalWtKg: true } });
      if (!p) continue;
      const std = p.sectionKey ? await prisma.sectionMaster.findUnique({ where: { sectionKey: p.sectionKey }, select: { kgPerM: true } }) : null;
      const br: Row = { Order: o.poNumber, 'BOM line': p.id, Row: p.rowNo, Mark: p.markNo, Section: p.sectionKey, 'kg/m old': p.kgPerM?.toNumber() ?? null, 'kg/m new': std?.kgPerM.toNumber() ?? null, 'Total kg old': p.totalWtKg?.toNumber() ?? null, 'Total kg new': null as number | null, Action: '' };
      bomRows.push(br);
      if (!std) {
        br.Action = 'section not in the section master – left';
        continue;
      }
      const k = std.kgPerM.toNumber();
      const unit = p.lengthMm ? r3((k * p.lengthMm) / 1000) : null;
      const total = unit !== null && p.totalQty ? r3(unit * p.totalQty.toNumber()) : null;
      br['Total kg new'] = total;
      if (p.kgPerM?.toNumber() === k) {
        br.Action = 'already the standard kg/m';
        continue;
      }
      if (!apply) {
        br.Action = 'kg/m to the section master';
        continue;
      }
      await prisma.$transaction(async (tx) => {
        await tx.bomPiece.update({ where: { id: p.id }, data: { kgPerM: new Prisma.Decimal(k), unitWtKg: unit === null ? null : new Prisma.Decimal(unit), totalWtKg: total === null ? null : new Prisma.Decimal(total), flagKgm: false, issues: null } });
        await log(tx, 'bom_pieces', p.id, 'kg_per_m', String(p.kgPerM ?? ''), { job: PD_FEATURES_JOB, kgPerM: k, unitWtKg: unit, totalWtKg: total, reason: 'client BOM typo – standard kg/m of the section (rule: weights are standard, never typed)' });
      });
      br.Action = 'kg/m set to the section master, weight recomputed';
    }
  }

  const closedRows = lineRows.filter((r) => String(r.Action).startsWith('line / card closed'));
  return {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – features, card lines, card operations, BOM kg/m (edit_logs per change)' : 'Dry run – report only (no AI call; cached readings only)' },
      { Item: 'Orders', Value: orders.map((o) => `${o.poNumber} (${o.docketNo ?? ''})`).join('; ') || `none found for ${poKeys.join(', ')}` },
      { Item: 'Uploaded part-drawing files read', Value: `${fileRows.length} (${aiReads} AI read(s) now)` },
      { Item: 'Marks read from the files', Value: markRows.length },
      { Item: apply ? 'Feature rows saved (source Reference, To confirm)' : 'Marks with feature rows to save', Value: apply ? featuresSaved : markRows.filter((r) => String(r.Result).includes('to save')).length },
      { Item: 'Card lines of the orders (draft / released plans)', Value: lineRows.length },
      { Item: apply ? 'Card lines updated' : 'Card lines to update', Value: apply ? linesUpdated : lineRows.filter((r) => String(r.Action).startsWith('add ')).length },
      { Item: 'Card operations', Value: apply ? `${opsAdded} added, ${opsIncreased} increased` : '–' },
      { Item: 'Closed card lines (cutting done) – holes / bends still to plan', Value: closedRows.length },
      { Item: 'BOM lines kg/m to standard', Value: bomRows.length },
      { Item: apply ? 'Plain generated part drawings superseded' : 'Plain generated part drawings to supersede', Value: apply ? superseded : supRows.filter((r) => String(r.Action).startsWith('to supersede')).length },
      { Item: 'Undo', Value: 'feature rows of the run deleted; card lines, card operations and BOM lines back from the run\'s copy' },
    ],
    Files: fileRows,
    Marks: markRows,
    'Card lines': lineRows,
    'BOM kg/m': bomRows,
    'Part drawings': supRows,
  };
}

/** Undo (inside undoRun's transaction): see the header. */
export async function undoPdFeatures(c: PgClient, runUser: string, bk: (t: string) => string | undefined): Promise<string> {
  const logged = async (table: string, extra = '') => (await c.query(`SELECT DISTINCT record_id AS id FROM "edit-logs" WHERE table_name = $1 AND user_name = $2 ${extra}`, [table, runUser])).rows.map((r) => Number(r.id));
  const fe = await c.query('DELETE FROM drawing_features WHERE created_by_name = $1', [runUser]);
  const lineIds = await logged('production_card_line');
  const bl = bk('production_card_line');
  const lr = bl && lineIds.length ? ((await c.query(`UPDATE production_card_line x SET process_route = b.process_route, route_source = b.route_source, route_hold = b.route_hold, part_drawing_file_id = b.part_drawing_file_id FROM ${bl} b WHERE x.card_line_id = b.card_line_id AND x.card_line_id = ANY($1::int[])`, [lineIds])).rowCount ?? 0) : 0;
  if (bl && lineIds.length) await c.query(`UPDATE production_card_line x SET status = b.status, closed_at = b.closed_at FROM ${bl} b WHERE x.card_line_id = b.card_line_id AND x.card_line_id = ANY($1::int[])`, [lineIds]);
  const cardIds = await logged('production_card');
  const bc = bk('production_card');
  if (bc && cardIds.length) await c.query(`UPDATE production_card x SET status = b.status, closed_at = b.closed_at FROM ${bc} b WHERE x.card_id = b.card_id AND x.card_id = ANY($1::int[])`, [cardIds]);
  const added = await logged('card_operation', "AND old_value = 'NONE (New Record)'");
  const changed = (await logged('card_operation', "AND old_value IS DISTINCT FROM 'NONE (New Record)'")).filter((id) => !added.includes(id));
  const od = added.length ? ((await c.query('DELETE FROM card_operation WHERE id = ANY($1::int[])', [added])).rowCount ?? 0) : 0;
  const bo = bk('card_operation');
  const ob = bo && changed.length ? ((await c.query(`UPDATE card_operation x SET planned_pcs = b.planned_pcs, planned_kg = b.planned_kg, sequence = b.sequence FROM ${bo} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [changed])).rowCount ?? 0) : 0;
  const dfIds = await logged('drawing_files');
  const bd = bk('drawing_files');
  if (bd && dfIds.length) await c.query(`UPDATE drawing_files x SET status = b.status, superseded_by_id = b.superseded_by_id FROM ${bd} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [dfIds]);
  const pids = await logged('bom_pieces');
  const bp = bk('bom_pieces');
  const pb = bp && pids.length ? ((await c.query(`UPDATE bom_pieces x SET kg_per_m = b.kg_per_m, unit_wt_kg = b.unit_wt_kg, total_wt_kg = b.total_wt_kg, flag_kgm = b.flag_kgm, issues = b.issues FROM ${bp} b WHERE x.id = b.id AND x.id = ANY($1::int[])`, [pids])).rowCount ?? 0) : 0;
  return `${fe.rowCount} feature row(s) deleted; ${lr} card line(s) back; ${od} card operation(s) deleted, ${ob} back; ${pb} BOM line(s) back to their kg/m`;
}
