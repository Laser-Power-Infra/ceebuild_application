// BASE_CHNL_HINGE_1912 (Puja 19-12-2026). Values and reasons: src/lib/drawingmap/baseChnlHinge1912.ts.
//  1. PO NC26Y-00016: BASE-CHNL-33KV / -11KV part drawings re-made with the DP-6 / DP-4 slots (REPLACE the 2 round
//     holes), new revision waits for validation, old one superseded (holesRemakeForOrder, as LANARSY_L50_HOLES_1812).
//  2. PO N926Y-00023: hinge pins 1-FHP-1 / 3-FHP-1 get the Ceebuild L-pin design as order-level drawing features
//     (For approval, to confirm), then the automatic part drawings make their sheets.
//  Dry run = the plan; Undo = as HOLES_CAPTURE_1012 (re-made sheets / validations go, old sheets current) + the run's
//  feature rows removed. No AI call.
import { needUser, type JobCtx, type JobReport } from './jobTypes';
import { poNoKey } from '@/lib/orders/poNumber';
import { norm } from '@/lib/drawingmap/mapping';
import { storedPartModel } from '@/lib/drawingmap/partDrawingCopy';
import type { FabFeature } from '@/lib/fabdrawing/geometry';
import { BASE_CHNL_FROM, BASE_CHNL_HINGE_JOB, CHANNELS, HINGE_PIN_MARKS, HINGE_PIN_NOTE, KESCO_PO, UPCL_PO, channelFeatures, channelSheetFits, hingePinFeatures, hingePinFits } from '@/lib/drawingmap/baseChnlHinge1912';

export const BASE_CHNL_HINGE_LABEL =
  'UPCL NC26Y-00016 base channels as per DP-6 / DP-4 (4 × Ø18x36 + 8 × Ø18x27 slots, replace the 2 round holes; new revision to validate) + KESCo N926Y-00023 hinge pins 1-FHP-1 / 3-FHP-1 (Ceebuild L-pin design, For approval) – Puja 19-12-2026. No AI call.';

type Row = Record<string, unknown>;

export async function runBaseChnlHinge1912(ctx: JobCtx): Promise<JobReport> {
  const user = needUser(ctx);
  const apply = ctx.apply && !!user;
  const runUser = { id: user?.id || null, name: user?.name ?? 'dry run' };
  const { prisma } = await import('@/lib/prisma');
  const { currentPartDrawings } = await import('@/modules/drawingValidation/server/service');
  const { holesRemakeForOrder } = await import('@/modules/drawingmap/server/holesRemake');
  const orders = await prisma.order.findMany({ where: { cancelStatus: null }, select: { id: true, poNumber: true } });
  const find = (po: string) => orders.find((o) => poNoKey(o.poNumber) === poNoKey(po)) ?? null;
  const marks: Row[] = [];
  const errors: Row[] = [];

  // 1. UPCL base channels
  const up = find(UPCL_PO);
  if (!up) errors.push({ PO: UPCL_PO, Error: 'live order not found' });
  else {
    const current = await currentPartDrawings([up.id]);
    const pending = new Map<string, FabFeature[]>();
    const picked: string[] = [];
    for (const p of CHANNELS) {
      const c = current.get(`${up.id}|${norm(p.mark)}`);
      const base = { PO: up.poNumber, Mark: p.mark, 'Client drawing': `${p.drawingNo} (${p.member})` };
      if (!c) {
        marks.push({ ...base, Result: 'skipped', Reason: 'no current part drawing' });
        continue;
      }
      const df = c.kind === 'DF' ? await prisma.drawingFile.findUnique({ where: { id: c.id }, select: { meta: true, source: true } }) : null;
      const model = c.kind === 'DF' ? (df?.source === 'GENERATED' ? storedPartModel(df.meta, c.page) : null) : c.model;
      const fit = channelSheetFits(p, { section: model?.section, lengthMm: model?.lengthMm });
      if (!model || !fit.ok) {
        marks.push({ ...base, Sheet: `${c.drawingNo} r${c.revision}`, Result: 'skipped', Reason: model ? fit.reason : 'no stored drawing model' });
        continue;
      }
      pending.set(norm(p.mark), channelFeatures(p));
      picked.push(norm(p.mark));
      marks.push({ ...base, Sheet: `${c.drawingNo} r${c.revision}`, Result: 'pattern set' });
    }
    // One mark at a time: both channels are pages of one sheet file, and the re-make takes one mark per file.
    for (const mk of picked) {
      try {
        const cur = await currentPartDrawings([up.id]);
        const h = await holesRemakeForOrder(up.id, runUser, { apply, task: true, marks: [mk], current: cur, pending: new Map([[up.id, new Map([[mk, pending.get(mk)!]])]]), replace: true, from: BASE_CHNL_FROM });
        for (const e of h.errors) errors.push({ PO: up.poNumber, Error: e });
        if (h.note) errors.push({ PO: up.poNumber, Error: h.note });
        for (const x of h.rows) {
          const r = marks.find((m) => m.PO === up.poNumber && norm(String(m.Mark)) === norm(x.mark));
          const res = x.action === 'REMAKE' ? (apply && x.fileId ? `re-made ${x.newSheet} (file #${x.fileId}) – validate` : 'to re-make as a new revision – validate') : x.action === 'KEEP' ? 'kept' : 'skipped';
          if (r) Object.assign(r, { 'Holes now': x.sheetHoles, 'Client holes': x.captured, Result: res, Reason: x.reason });
        }
      } catch (e) {
        errors.push({ PO: up.poNumber, Error: (e as Error).message });
      }
    }
  }

  // 2. KESCo hinge pins
  const ke = find(KESCO_PO);
  if (!ke) errors.push({ PO: KESCO_PO, Error: 'live order not found' });
  else {
    const { loadMapping } = await import('@/modules/drawingmap/server/load');
    const m = await loadMapping(ke.id, { sync: false });
    let saved = 0;
    for (const mk of HINGE_PIN_MARKS) {
      const row = m.rows.find((r) => norm(r.markNo) === norm(mk));
      const base = { PO: ke.poNumber, Mark: mk, 'Client drawing': 'none – Ceebuild design (For approval)' };
      if (!row) {
        marks.push({ ...base, Result: 'skipped', Reason: 'BOM line not found' });
        continue;
      }
      const fit = hingePinFits({ section: row.sectionKey ?? row.section, lengthMm: row.lengthMm });
      if (!fit.ok) {
        marks.push({ ...base, Result: 'skipped', Reason: fit.reason });
        continue;
      }
      const have = await prisma.drawingFeature.count({ where: { orderId: ke.id, markNo: norm(mk) } });
      if (have) {
        marks.push({ ...base, Result: `${have} feature row(s) already on the order – kept` });
        continue;
      }
      const feats = hingePinFeatures(norm(mk));
      if (!apply) {
        marks.push({ ...base, Result: `${feats.length} feature rows to save (90° bend at 40, Ø5 split-pin hole at 158)`, Reason: HINGE_PIN_NOTE });
        continue;
      }
      await prisma.$transaction(async (tx) => {
        for (const ft of feats) {
          const made = await tx.drawingFeature.create({
            data: { orderId: ke.id, markNo: ft.markNo, kind: ft.kind, positions: ft.positionsMm.join(', '), diaMm: ft.diaMm, offsetMm: ft.offsetMm, face: ft.face, count: ft.count, bendAngle: ft.bendAngle, bendRadius: ft.bendRadius, source: ft.source, toConfirm: ft.toConfirm, note: ft.note, createdByName: runUser.name },
            select: { id: true },
          });
          await tx.editLog.create({ data: { tableName: 'drawing_features', recordId: made.id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue: JSON.stringify({ job: BASE_CHNL_HINGE_JOB, order: ke.poNumber, mark: ft.markNo, kind: ft.kind, positions: ft.positionsMm, dia: ft.diaMm, bend: ft.bendAngle }), userId: runUser.id, userName: runUser.name } });
        }
      });
      saved++;
      marks.push({ ...base, Result: `${feats.length} feature rows saved`, Reason: HINGE_PIN_NOTE });
    }
    if (apply && saved) {
      try {
        const { autoPartDrawingsForOrder } = await import('@/modules/drawingmap/server/autoPartDrawings');
        const r = await autoPartDrawingsForOrder(ke.id, 'DAILY');
        marks.push({ PO: ke.poNumber, Mark: 'part drawings', Result: `generated ${r.generated.join(', ') || 'none'}; cannot ${r.cannot.length}`, Reason: r.cannot.map((c) => `${c.mark}: ${c.reason}`).join(' · ').slice(0, 500) || r.error || '' });
      } catch (e) {
        errors.push({ PO: ke.poNumber, Error: `part drawings: ${(e as Error).message}` });
      }
    }
  }

  const report: JobReport = {
    Summary: [
      { Item: 'Mode', Value: apply ? 'APPLY – base channel sheets re-made (validate), hinge pin features saved + part drawings made (edit_logs)' : 'Dry run – nothing written' },
      { Item: 'Job', Value: BASE_CHNL_HINGE_JOB },
      { Item: 'Errors', Value: errors.length },
    ],
    Marks: marks,
  };
  if (errors.length) report.Errors = errors;
  return report;
}
